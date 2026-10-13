import { expect, test } from 'vitest';
import { parseSshConfig } from './ssh-config';

test('a bare Tailscale alias imports with automatic auth and no agent requirement', () => {
  expect(parseSshConfig('Host tail-workstation\n HostName workstation.example.ts.net\n User alice', 'local', '/home/local')[0])
    .toMatchObject({ authMethod: 'auto', privateKeyPath: '', agentSocket: '', username: 'alice' });
});

test('matching wildcard defaults are resolved in file order, including negations', () => {
  const config = 'Host prod-one\n User deploy\nHost prod-two\nHost prod-* !prod-two\n IdentityFile "~/.ssh/prod key"\nHost *\n User fallback\n Port 2200';
  const entries = parseSshConfig(config, 'local', '/home/local');
  expect(entries).toHaveLength(2);
  expect(entries[0]).toMatchObject({ username: 'deploy', port: 2200, authMethod: 'privateKey', privateKeyPath: '/home/local/.ssh/prod key' });
  expect(entries[1]).toMatchObject({ username: 'fallback', port: 2200, authMethod: 'auto' });
});

test('host names treat regex punctuation literally and repeated blocks use first values', () => {
  const entries = parseSshConfig('Host a.b\n User first\nHost a.b\n User second\nHost axb\nHost a.b\n IdentityFile /key', 'local', '/home/local');
  expect(entries[0]).toMatchObject({ username: 'first', privateKeyPath: '/key' });
  expect(entries[1]).toMatchObject({ username: 'local', authMethod: 'auto' });
});
