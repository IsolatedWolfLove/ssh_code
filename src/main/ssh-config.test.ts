import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { parseSshConfig } from './ssh-config';

test('a bare Tailscale alias imports with automatic auth and no agent requirement', () => {
  expect(parseSshConfig('Host tail-workstation\n HostName workstation.example.ts.net\n User alice', 'local', '/home/local')[0])
    .toMatchObject({ authMethod: 'auto', privateKeyPath: '', agentSocket: '', username: 'alice' });
});

test('matching wildcard defaults are resolved in file order, including negations', () => {
  const config = 'Host prod-one\n User deploy\nHost prod-two\nHost prod-* !prod-two\n IdentityFile "~/.ssh/prod key"\nHost *\n User fallback\n Port 2200';
  const entries = parseSshConfig(config, 'local', '/home/local');
  expect(entries).toHaveLength(2);
  expect(entries[0]).toMatchObject({ username: 'deploy', port: 2200, authMethod: 'privateKey', privateKeyPath: path.join('/home/local', '.ssh', 'prod key') });
  expect(entries[1]).toMatchObject({ username: 'fallback', port: 2200, authMethod: 'auto' });
});

test('host names treat regex punctuation literally and repeated blocks use first values', () => {
  const entries = parseSshConfig('Host a.b\n User first\nHost a.b\n User second\nHost axb\nHost a.b\n IdentityFile /key', 'local', '/home/local');
  expect(entries[0]).toMatchObject({ username: 'first', privateKeyPath: '/key' });
  expect(entries[1]).toMatchObject({ username: 'local', authMethod: 'auto' });
});

test.each([
  { name: 'POSIX', join: path.posix.join, directory: '/home/local', expected: '/home/local/.ssh/prod key' },
  { name: 'Windows', join: path.win32.join, directory: 'C:/Users/local', expected: 'C:/Users/local/.ssh/prod key'.replaceAll('/', String.fromCharCode(92)) },
])('home expansion follows $name path conventions', ({ join, directory, expected }) => {
  const spy = vi.spyOn(path, 'join').mockImplementation(join);
  try {
    const input = parseSshConfig('Host prod\n IdentityFile "~/.ssh/prod key"', 'local', directory)[0];
    expect(input.privateKeyPath).toBe(expected);
  } finally {
    spy.mockRestore();
  }
});
