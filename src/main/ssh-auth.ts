import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';
import type { AnyAuthMethod, AuthenticationType, AuthHandlerMiddleware, NextAuthHandler } from 'ssh2';
import type { ConnectInput } from '../shared/contracts';

// Read only conventional identities, never scan arbitrary files in ~/.ssh.
// Encrypted identities remain usable through ssh-agent.
export async function buildAutomaticAuth(input: ConnectInput): Promise<AuthHandlerMiddleware> {
  const username = input.username.trim();
  const attempts: Array<AnyAuthMethod | AuthenticationType> = [{ type: 'none', username }];
  const socket = input.agentSocket?.trim() || process.env.SSH_AUTH_SOCK;
  if (socket) {
    const agent = ssh2.createAgent(socket);
    const available = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 2000);
      agent.getIdentities((error, keys) => {
        clearTimeout(timeout);
        resolve(!error && Boolean(keys?.length));
      });
    });
    if (available) attempts.push({ type: 'agent', username, agent });
  }
  for (const name of ['id_rsa', 'id_ecdsa', 'id_ed25519']) {
    try {
      const key = await fs.readFile(path.join(os.homedir(), '.ssh', name));
      const parsed = ssh2.utils.parseKey(key);
      if (!(parsed instanceof Error)) attempts.push({ type: 'publickey', username, key });
    } catch {
      // A missing/unreadable default identity must not block other methods.
    }
  }
  if (input.password) attempts.push({ type: 'password', username, password: input.password });
  attempts.push('keyboard-interactive');
  const indices = new WeakMap<NextAuthHandler, number>();
  return (authsLeft, _partialSuccess, next) => {
    // The same ConnectConfig is reused for SFTP/search/terminal transports.
    let index = !authsLeft ? 0 : indices.get(next) ?? 0;
    while (index < attempts.length) {
      const attempt = attempts[index++];
      indices.set(next, index);
      const type = typeof attempt === 'string' ? attempt : attempt.type;
      const serverType = type === 'agent' ? 'publickey' : type;
      if (!authsLeft || type === 'none' || authsLeft.includes(serverType)) {
        next(attempt);
        return;
      }
    }
    next(false as never); // ssh2 ends authentication when all candidates fail.
  };
}
