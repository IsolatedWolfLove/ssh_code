import type { ConnectInput } from '../../../shared/contracts';

type Target = Pick<ConnectInput, 'host'> & Partial<Pick<ConnectInput, 'username' | 'port'>>;

// Parse only address components. Never run pasted commands or silently drop SSH options.
export function parseConnectionTarget(input: string): Target | null {
  const parts = input.trim().split(/\s+/);
  const command = parts[0] === 'ssh' && parts.length > 1;
  if (command) parts.shift();
  let address: string | undefined;
  let portText: string | undefined;
  while (parts.length) {
    const arg = parts.shift()!;
    if (command && arg.startsWith('-p') && portText === undefined) {
      portText = arg.slice(2) || parts.shift();
      if (!portText) return null;
    } else if (arg.startsWith('-') || address) return null;
    else address = arg;
  }
  if (!address) return null;

  const match = /^(?:([\w.+-]+)@)?(\[[\da-fA-F:.%_-]+\]|[\w.-]+)(?::(\d+))?$/.exec(address);
  if (!match || (match[3] && portText)) return null;
  const [, username, host, port] = match;
  const result: Target = { host: host.replace(/^\[|\]$/g, '') };
  if (username) result.username = username;
  portText ??= port;
  if (portText) {
    if (!/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) return null;
    result.port = Number(portText);
  }
  return result;
}
