/**
 * End-to-end exercise of the resumable transfer engine against a real ssh2 SFTP
 * server (test-sftp-server.ts) running on loopback. Unlike transfer.test.ts —
 * which unit-tests the pure helpers — this drives the actual SshSessionManager
 * upload/download code paths over the SFTP wire protocol, so it covers the
 * byte-offset streams, `.part` staging + rename, resume-from-offset, and cancel.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ConnectInput, FileOperationEvent } from '../shared/contracts';
import { SshSessionManager } from './ssh-session';
import { startSftpServer, type SftpTestServer } from './test-sftp-server';
import { PART_SUFFIX } from './transfer';

let server: SftpTestServer;
let remoteRoot: string;
let localRoot: string;
let manager: SshSessionManager;
let events: FileOperationEvent[];

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function connectManager(): Promise<void> {
  manager = new SshSessionManager();
  events = [];
  manager.onFileOperationEvent((event) => {
    events.push(event);
  });

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error('Timed out waiting for filesystem to become ready'));
    }, 10_000);
    const unsubscribe = manager.onConnectionState((payload) => {
      if (payload.filesystemState === 'ready') {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
  });

  const input: ConnectInput = {
    host: '127.0.0.1',
    port: server.port,
    username: 'tester',
    authMethod: 'password',
    password: 'irrelevant',
    hostVerification: 'off',
  };
  await manager.connect(input);
  await ready;
}

beforeEach(async () => {
  remoteRoot = await makeTempDir('ssh-remote-');
  localRoot = await makeTempDir('ssh-local-');
  server = await startSftpServer(remoteRoot);
  // Loopback SSH handshakes can transiently starve when many vitest workers
  // run heavy key exchanges at once; a single retry keeps this deterministic
  // without masking product behaviour (the app's connect path is unchanged).
  try {
    await connectManager();
  } catch {
    await manager?.disconnect().catch(() => undefined);
    await connectManager();
  }
}, 30_000);

afterEach(async () => {
  await manager.disconnect().catch(() => undefined);
  await server.close().catch(() => undefined);
  await fs.rm(remoteRoot, { recursive: true, force: true }).catch(() => undefined);
  await fs.rm(localRoot, { recursive: true, force: true }).catch(() => undefined);
});

describe('resumable transfer engine (real SFTP)', () => {
  it('protects existing names, permissions and external edits', async () => {
    const target = path.join(remoteRoot, 'script');
    await fs.writeFile(target, 'original', { mode: 0o700 });
    await fs.writeFile(path.join(remoteRoot, 'other'), 'second');
    await expect(manager.createEntry({ parentPath: '/', name: 'script', kind: 'file' })).rejects.toThrow();
    await expect(manager.renameEntry({ path: '/other', nextName: 'script' })).rejects.toThrow();
    const file = await manager.readFile('/script');
    expect(file.content).toBe('original');
    await fs.writeFile(target, 'changed');
    const input = { path: '/script', content: 'local', expectedRevision: file.revision };
    const result = await manager.writeFileAtomic(input);
    expect(result.conflict?.content).toBe('changed');
    expect(await fs.readFile(target, 'utf8')).toBe('changed');
    const saved = await manager.writeFileAtomic({ ...input, expectedRevision: result.conflict?.revision });
    expect(saved.revision).toBeTruthy();
    expect(await fs.readFile(target, 'utf8')).toBe('local');
    if (process.platform !== 'win32') expect((await fs.stat(target)).mode & 0o777).toBe(0o700);
  }, 15000);

  it('uploads a file, reports byte progress, and stages through a .part', async () => {
    const payload = Buffer.alloc(512 * 1024, 7); // 512 KiB
    const localFile = path.join(localRoot, 'dataset.bin');
    await fs.writeFile(localFile, payload);

    const result = await manager.uploadLocalEntries({
      operationId: 'up-1',
      remotePath: '/',
      localPaths: [localFile],
      conflictStrategy: 'overwrite',
    });

    expect(result.status).toBe('completed');

    // Bytes landed intact at the final path, no leftover .part.
    const uploaded = await fs.readFile(path.join(remoteRoot, 'dataset.bin'));
    expect(uploaded.length).toBe(payload.length);
    expect(uploaded.equals(payload)).toBe(true);
    const remoteEntries = await fs.readdir(remoteRoot);
    expect(remoteEntries.some((name) => name.endsWith(PART_SUFFIX))).toBe(false);

    // Progress events carried real byte counts ending at total.
    const running = events.filter((e) => e.operationId === 'up-1' && e.status === 'running');
    const withBytes = running.filter((e) => typeof e.totalBytes === 'number' && e.totalBytes > 0);
    expect(withBytes.length).toBeGreaterThan(0);
    const last = withBytes[withBytes.length - 1];
    expect(last.totalBytes).toBe(payload.length);
    expect(last.transferredBytes).toBe(payload.length);
    expect(last.transport).toBe('sftp');
  });

  it.each([true, false])('verifies an upload partial before resuming (matching %s)', async (matches) => {
    const payload = Buffer.alloc(400 * 1024, 3);
    const localFile = path.join(localRoot, 'resume.bin');
    await fs.writeFile(localFile, payload);

    const alreadyThere = 150 * 1024;
    const partial = matches ? payload.subarray(0, alreadyThere) : Buffer.alloc(alreadyThere, 0xaa);
    await fs.writeFile(path.join(remoteRoot, `resume.bin${PART_SUFFIX}`), partial);

    const result = await manager.uploadLocalEntries({
      operationId: 'up-resume',
      remotePath: '/',
      localPaths: [localFile],
      conflictStrategy: 'overwrite',
    });
    expect(result.status).toBe('completed');

    const uploaded = await fs.readFile(path.join(remoteRoot, 'resume.bin'));
    expect(uploaded.equals(payload)).toBe(true);
    const withBytes = events.filter(
      (e) => e.operationId === 'up-resume' && typeof e.transferredBytes === 'number',
    );
    expect(withBytes.some(e => e.transferredBytes === alreadyThere)).toBe(matches);
    const finalByteEvent = withBytes[withBytes.length - 1];
    expect(finalByteEvent.transferredBytes).toBe(payload.length);
  });

  it('cancel mid-upload keeps the .part so a later run resumes', async () => {
    const payload = Buffer.alloc(4 * 1024 * 1024, 9); // 4 MiB, big enough to cancel mid-flight
    const localFile = path.join(localRoot, 'big.bin');
    await fs.writeFile(localFile, payload);

    // Cancel as soon as we see the first byte-carrying progress event.
    const unsubscribe = manager.onFileOperationEvent((event) => {
      if (
        event.operationId === 'cancel-1' &&
        event.status === 'running' &&
        typeof event.transferredBytes === 'number' &&
        event.transferredBytes > 0
      ) {
        manager.cancelFileOperation('cancel-1');
      }
    });

    const result = await manager.uploadLocalEntries({
      operationId: 'cancel-1',
      remotePath: '/',
      localPaths: [localFile],
      conflictStrategy: 'overwrite',
    });
    unsubscribe();

    // Operation resolves without throwing and surfaces a canceled event.
    expect(result.status).toBe('completed');
    const canceled = events.find((e) => e.operationId === 'cancel-1' && e.status === 'canceled');
    expect(canceled).toBeDefined();

    // The final file was NOT produced, but a .part survives for resume.
    const remoteEntries = await fs.readdir(remoteRoot);
    expect(remoteEntries).toContain(`big.bin${PART_SUFFIX}`);
    expect(remoteEntries).not.toContain('big.bin');
  });

  it('downloads a file with byte progress and stages through a local .part', async () => {
    const payload = Buffer.alloc(256 * 1024, 5);
    await fs.writeFile(path.join(remoteRoot, 'out.bin'), payload);
    const localTarget = path.join(localRoot, 'out.bin');

    const result = await manager.downloadEntry({
      operationId: 'down-1',
      remotePath: '/out.bin',
      localPath: localTarget,
      conflictStrategy: 'overwrite',
    });
    expect(result.status).toBe('completed');

    const downloaded = await fs.readFile(localTarget);
    expect(downloaded.equals(payload)).toBe(true);
    const localEntries = await fs.readdir(localRoot);
    expect(localEntries.some((name) => name.endsWith(PART_SUFFIX))).toBe(false);

    const withBytes = events.filter(
      (e) => e.operationId === 'down-1' && typeof e.transferredBytes === 'number' && e.totalBytes,
    );
    expect(withBytes.length).toBeGreaterThan(0);
    const last = withBytes[withBytes.length - 1];
    expect(last.transferredBytes).toBe(payload.length);
    expect(last.totalBytes).toBe(payload.length);
  });

  it('downloads a directory recursively', async () => {
    await fs.mkdir(path.join(remoteRoot, 'project', 'nested'), { recursive: true });
    await fs.writeFile(path.join(remoteRoot, 'project', 'README.md'), 'top level');
    await fs.writeFile(path.join(remoteRoot, 'project', 'nested', 'data.txt'), 'nested');
    const localTarget = path.join(localRoot, 'project');

    const result = await manager.downloadEntry({
      operationId: 'download-directory',
      remotePath: '/project',
      localPath: localTarget,
      conflictStrategy: 'overwrite',
    });

    expect(result.status).toBe('completed');
    await expect(fs.readFile(path.join(localTarget, 'README.md'), 'utf8')).resolves.toBe('top level');
    await expect(fs.readFile(path.join(localTarget, 'nested', 'data.txt'), 'utf8')).resolves.toBe('nested');
    expect(events.some((event) => event.operationId === 'download-directory' && event.status === 'completed')).toBe(true);
  });

  it('deletes a directory that contains a hidden resumable-transfer .part file', async () => {
    const directory = path.join(remoteRoot, 'stale-transfer');
    await fs.mkdir(directory);
    await fs.writeFile(path.join(directory, `interrupted.bin${PART_SUFFIX}`), 'partial');

    // The regular explorer list keeps temporary parts out of sight.
    expect(await manager.readDir('/stale-transfer')).toEqual([]);

    await manager.deleteEntry({ path: '/stale-transfer', operationId: 'delete-part-directory' });

    await expect(fs.access(directory)).rejects.toThrow();
    expect(events.some((event) => event.operationId === 'delete-part-directory' && event.status === 'completed')).toBe(true);
  });

  it.each([true, false])('verifies a download partial before resuming (matching %s)', async (matches) => {
    const payload = Buffer.alloc(300 * 1024, 2);
    await fs.writeFile(path.join(remoteRoot, 'dl-resume.bin'), payload);

    const localTarget = path.join(localRoot, 'dl-resume.bin');
    const alreadyThere = 120 * 1024;
    const partial = matches ? payload.subarray(0, alreadyThere) : Buffer.alloc(alreadyThere, 0xbb);
    await fs.writeFile(`${localTarget}${PART_SUFFIX}`, partial);

    const result = await manager.downloadEntry({
      operationId: 'down-resume',
      remotePath: '/dl-resume.bin',
      localPath: localTarget,
      conflictStrategy: 'overwrite',
    });
    expect(result.status).toBe('completed');

    const downloaded = await fs.readFile(localTarget);
    expect(downloaded.equals(payload)).toBe(true);
    const withBytes = events.filter(
      (e) => e.operationId === 'down-resume' && typeof e.transferredBytes === 'number',
    );
    expect(withBytes.some(e => e.transferredBytes === alreadyThere)).toBe(matches);
    const finalByteEvent = withBytes[withBytes.length - 1];
    expect(finalByteEvent.transferredBytes).toBe(payload.length);
  });
});
