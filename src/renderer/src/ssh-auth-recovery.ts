import type { ConnectInput } from '../../shared/contracts';

export function needsPrivateKeyPassphrase(input: ConnectInput, message: string): boolean {
  return input.authMethod === 'privateKey' &&
    Boolean(input.privateKeyPath?.trim()) &&
    /encrypted|passphrase protected|passphrase required|incorrect passphrase|bad passphrase/i.test(message);
}
