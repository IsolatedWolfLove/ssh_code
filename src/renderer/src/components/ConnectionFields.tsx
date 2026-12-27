import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import {
  Eye, EyeOff, FileKey2, FolderOpen, KeyRound, LockKeyhole, Network, ScanSearch, Server,
  ShieldCheck, UserRound,
} from 'lucide-react';
import type { AuthMethod, ConnectInput, JumpHostInput } from '../../../shared/contracts';
import { parseConnectionTarget } from '../lib/connection-target';
import api from '../lib/api';
import { getErrorMessage } from '../lib/workspace';

const methods = [
  { id: 'password', label: 'Password', Icon: LockKeyhole },
  { id: 'privateKey', label: 'SSH key', Icon: FileKey2 },
  { id: 'auto', label: 'Auto', Icon: ScanSearch },
  { id: 'agent', label: 'Agent', Icon: ShieldCheck },
  { id: 'tailscale', label: 'Tailscale', Icon: Network },
] as const;

export function PathField({ label, value, placeholder, onChange, knownHosts }: {
  label: string; value?: string; placeholder: string; onChange: (value: string) => void; knownHosts?: boolean;
}) {
  const [error, setError] = useState('');
  async function browse() {
    setError('');
    try {
      const path = await (knownHosts ? api.pickKnownHostsPath() : api.pickPrivateKeyPath());
      if (path) onChange(path);
    } catch (error) {
      setError(getErrorMessage(error, 'Could not open the file picker'));
    }
  }
  return (
    <div className="connection-field">
      <span>{label}</span>
      <div className="input-shell">
        <FileKey2 size={16} />
        <input aria-label={label} value={value ?? ''} placeholder={placeholder} required
          pattern=".*\S.*" onChange={e => onChange(e.target.value)} />
        <button type="button" className="browse-button" onClick={browse} title={`Browse for ${label}`}>
          <FolderOpen size={16} /> Browse
        </button>
      </div>
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  );
}

function SecretField({ label, value, placeholder, onChange, required }: {
  label: string; value?: string; placeholder: string; onChange: (value: string) => void; required?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!value) setVisible(false);
  }, [value]);
  return (
    <div className="connection-field">
      <span>{label}</span>
      <div className="input-shell">
        <KeyRound size={16} />
        <input type={visible ? 'text' : 'password'} aria-label={label} value={value ?? ''} required={required}
          placeholder={placeholder} autoComplete="off" onChange={e => onChange(e.target.value)} />
        <button type="button" className="icon-button" onClick={() => setVisible(!visible)}
          title={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}>
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
}

export function ConnectionFields({ value, onChange, jump = false, tailscaleUser }: {
  value: ConnectInput | JumpHostInput;
  onChange: (change: Partial<ConnectInput>) => void;
  jump?: boolean;
  tailscaleUser?: string;
}) {
  const method = value.authMethod ?? 'password';
  const isTailscale = method === 'tailscale';
  const user = useRef<HTMLInputElement>(null);

  function chooseMethod(authMethod: AuthMethod) {
    if (authMethod === 'tailscale') {
      onChange({ authMethod, port: 22, jumpHost: undefined, hostVerification: 'off',
        username: value.username || tailscaleUser || '' });
    } else onChange({ authMethod });
  }

  function pasteAddress(event: ClipboardEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    if (field.selectionStart !== 0 || field.selectionEnd !== field.value.length) return;
    const text = event.clipboardData.getData('text');
    const target = parseConnectionTarget(text);
    if (!target || (isTailscale && target.port && target.port !== 22)) return;
    event.preventDefault();
    onChange(target);
    if (!target.username && !value.username) user.current?.focus();
  }

  return (
    <>
      <div className="host-fields">
        <label className="connection-field">
          <span>Host</span>
          <span className="input-shell">
            <Server size={16} />
            <input id={jump ? 'jump-host' : 'ssh-host'} value={value.host} required autoComplete="off"
              autoFocus={!jump} spellCheck={false} placeholder={isTailscale ? 'Tailscale hostname or IP' : 'Hostname or IP address'}
              onPaste={pasteAddress} onChange={e => onChange({ host: e.target.value })}
              onBlur={e => {
                const target = parseConnectionTarget(e.target.value);
                if (target && (!isTailscale || !target.port || target.port === 22)) onChange(target);
              }}
              pattern="[^\s@]+" title="Enter a hostname, IP address or paste ssh user@host -p 22" />
          </span>
        </label>
        <label className="connection-field">
          <span>Port</span>
          <span className="input-shell">
            <input type="number" inputMode="numeric" min={1} max={65535} required disabled={isTailscale}
              value={value.port || ''} onChange={e => onChange({ port: Number(e.target.value) })} />
          </span>
        </label>
      </div>
      <label className="connection-field">
        <span>Username</span>
        <span className="input-shell">
          <UserRound size={16} />
          <input ref={user} required pattern=".*\S.*" autoComplete="username" value={value.username}
            onChange={e => onChange({ username: e.target.value })} placeholder="Remote username" />
        </span>
      </label>
      <div className="connection-field">
        <span>Authentication</span>
        <div className="auth-choice-row" role="group" aria-label={jump ? 'Jump host authentication' : 'Authentication'}>
          {methods.map(({ id, label, Icon }) => jump && id === 'tailscale' ? null : (
            <button key={id} type="button" className="auth-choice-button" aria-pressed={method === id}
              onClick={() => chooseMethod(id)}><Icon size={16} />{label}</button>
          ))}
        </div>
      </div>
      {method === 'password' && (
        <SecretField label="Password" value={value.password} required placeholder="SSH password"
          onChange={password => onChange({ password })} />
      )}
      {method === 'privateKey' && (
        <>
          <PathField label="Private key" value={value.privateKeyPath} placeholder="Path to private key"
            onChange={privateKeyPath => onChange({ privateKeyPath })} />
          <SecretField label="Passphrase" value={value.passphrase} placeholder="Optional key passphrase"
            onChange={passphrase => onChange({ passphrase })} />
        </>
      )}
      {method === 'agent' && (
        <label className="connection-field">
          <span>Agent socket</span>
          <span className="input-shell">
            <input value={value.agentSocket ?? ''} placeholder="Defaults to SSH_AUTH_SOCK"
              onChange={e => onChange({ agentSocket: e.target.value })} />
          </span>
        </label>
      )}
      {method === 'auto' && <p className="connection-help">Try your SSH agent and default private keys automatically.</p>}
      {isTailscale && <p className="connection-help">Enter a host above or select an online device to connect as this user.</p>}
    </>
  );
}
