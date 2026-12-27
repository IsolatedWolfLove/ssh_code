import { describe, expect, it } from 'vitest';
import { parseConnectionTarget } from './connection-target';

describe('SSH target input', () => {
  it.each([
    ['ssh -p 2222 dev@lab', { host: 'lab', username: 'dev', port: 2222 }],
    [' ssh lab -p22 ', { host: 'lab', port: 22 }],
    ['dev@host.local:2323', { host: 'host.local', username: 'dev', port: 2323 }],
    ['dev@[2001:db8::1]:2200', { host: '2001:db8::1', username: 'dev', port: 2200 }],
    ['10.0.0.1', { host: '10.0.0.1' }],
  ])('reads %s', (text, expected) => expect(parseConnectionTarget(text)).toEqual(expected));
  it.each(['ssh -i id lab', 'ssh lab ls', 'ssh -p 0 lab', 'lab:65536', 'lab:22;pwd',
    'ssh -p 22 lab:2222', 'ssh lab -p', 'ssh user@lab\nwhoami', 'user:secret@host',
    '2001:db8::1234', ''])('leaves %s untouched', text => expect(parseConnectionTarget(text)).toBeNull());
});
