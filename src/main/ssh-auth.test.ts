import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';
import type { AddressInfo } from 'node:net';
import type { ConnectConfig } from 'ssh2';
import { afterEach, expect, test, vi } from 'vitest';
import { buildAutomaticAuth } from './ssh-auth';

// ssh2's OpenSSH Ed25519 generator occasionally produces malformed keys.
// Node's SEC1 encoder gives the local handshake tests stable ECDSA fixtures.
function generateTestKey() {
  const key = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'sec1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  const parsed = ssh2.utils.parseKey(key);
  if (parsed instanceof Error) throw parsed;
  return { private: key, public: parsed.type + ' ' + parsed.getPublicSSH().toString('base64') };
}

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function setupHome() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ssh-auto-'));
  directories.push(directory);
  await mkdir(path.join(directory, '.ssh'));
  vi.spyOn(os, 'homedir').mockReturnValue(directory);
  vi.stubEnv('SSH_AUTH_SOCK', '');
  return directory;
}

async function handshake(config: ConnectConfig, method: 'none' | 'keyboard' | 'key', accepted?: Buffer) {
  const attempts: string[] = [];
  const server = new ssh2.Server({ hostKeys: [generateTestKey().private] });
  server.on('connection', (client) => {
    client.on('error', () => undefined);
    client.on('authentication', (context) => {
      attempts.push(context.method);
      if (method === 'none' && context.method === 'none') context.accept();
      else if (method === 'keyboard' && context.method === 'keyboard-interactive') {
        context.prompt([{ prompt: 'Continue', echo: false }], 'Tailscale SSH',
          'https://login.tailscale.com/a/test', (answers) => answers[0] === '' ? context.accept() : context.reject());
      } else if (method === 'key' && context.method === 'publickey' && context.key.data.equals(accepted!)) {
        // A test server only: the key matcher is enough to exercise client selection.
        context.accept();
      } else context.reject(['publickey', 'keyboard-interactive']);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new ssh2.Client();
  let instructions = '';
  client.on('keyboard-interactive', (_name, message, _lang, prompts, finish) => {
    instructions = message;
    finish(prompts.map(() => ''));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      client.once('ready', resolve);
      client.once('error', reject);
      client.connect({ ...config, host: '127.0.0.1', port: (server.address() as AddressInfo).port, readyTimeout: 3000 });
    });
    return { attempts, instructions };
  } finally {
    client.end();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('automatic auth accepts none and forwards Tailscale check prompts', async () => {
  await setupHome();
  const config = { username: 'alice', tryKeyboard: true, authHandler: await buildAutomaticAuth({ host: 'unused', port: 22, username: 'alice', authMethod: 'auto', password: '' }) };
  expect((await handshake(config, 'none')).attempts).toEqual(['none']);
  const result = await handshake(config, 'keyboard');
  expect(result.instructions).toContain('login.tailscale.com');
  expect(result.attempts).toContain('keyboard-interactive');
});

test('stale agent and invalid/unauthorized defaults do not block a later key; config supports concurrent reuse', async () => {
  const directory = await setupHome();
  const rejected = generateTestKey();
  const accepted = generateTestKey();
  await writeFile(path.join(directory, '.ssh', 'id_rsa'), rejected.private);
  await writeFile(path.join(directory, '.ssh', 'id_ecdsa'), 'invalid');
  await writeFile(path.join(directory, '.ssh', 'id_ed25519'), accepted.private);
  const parsed = ssh2.utils.parseKey(accepted.public);
  if (parsed instanceof Error) throw parsed;
  const config = { username: 'alice', tryKeyboard: true, authHandler: await buildAutomaticAuth({
    host: 'unused', port: 22, username: 'alice', authMethod: 'auto', password: '', agentSocket: path.join(directory, 'missing.sock'),
  }) };
  const results = await Promise.all([handshake(config, 'key', parsed.getPublicSSH()), handshake(config, 'key', parsed.getPublicSSH())]);
  for (const result of results) expect(result.attempts.filter((attempt) => attempt === 'publickey')).toHaveLength(3); // rejected probe, accepted probe, accepted signature
});
