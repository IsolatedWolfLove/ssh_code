import { expect, test } from 'vitest';
import { needsPrivateKeyPassphrase } from './ssh-auth-recovery';

test('agent, Tailscale, password and automatic failures never ask for a key passphrase', () => {
  for (const authMethod of ['agent', 'tailscale', 'password', 'auto'] as const) {
    expect(needsPrivateKeyPassphrase({ host: 'host', port: 22, username: 'user', authMethod, password: '' },
      'Private key authentication failed. Check the key path, key format, and passphrase.')).toBe(false);
    expect(needsPrivateKeyPassphrase({ host: 'host', port: 22, username: 'user', authMethod, password: '' },
      'passphrase required for encrypted key')).toBe(false);
  }
});

test('only an encrypted explicit private key asks for a passphrase', () => {
  const input = { host: 'host', port: 22, username: 'user', authMethod: 'privateKey' as const, password: '', privateKeyPath: '/key' };
  expect(needsPrivateKeyPassphrase(input, 'cannot parse privateKey: ssh: this private key is passphrase protected')).toBe(true);
  expect(needsPrivateKeyPassphrase(input, 'passphrase required for encrypted key')).toBe(true);
  expect(needsPrivateKeyPassphrase(input, 'cannot parse privateKey: invalid format. Check the key path, key format, and passphrase.')).toBe(false);
  expect(needsPrivateKeyPassphrase(input, 'unable to read private key: file not found')).toBe(false);
});
