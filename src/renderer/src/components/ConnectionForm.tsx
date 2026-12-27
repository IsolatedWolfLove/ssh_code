import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, CornerDownLeft, LoaderCircle, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { ConnectInput } from '../../../shared/contracts';
import { ConnectionFields, PathField } from './ConnectionFields';

export function ConnectionForm({ value, busy, tailscaleUser, onChange, onReset, onConnect }: {
  value: ConnectInput;
  busy: boolean;
  tailscaleUser?: string;
  onChange: (next: ConnectInput) => void;
  onReset: () => void;
  onConnect: () => void;
}) {
  const jump = value.jumpHost;
  const verify = value.hostVerification === 'knownHosts';
  const hasJump = Boolean(jump);
  const [advanced, setAdvanced] = useState(hasJump || verify);
  const [invalid, setInvalid] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (hasJump || verify) setAdvanced(true);
  }, [hasJump, verify]);

  function change(fields: Partial<ConnectInput>) {
    setInvalid(false);
    onChange({ ...value, ...fields });
  }

  return (
    <form className="connection-form" ref={form} noValidate onSubmit={event => {
      event.preventDefault();
      if (busy) return;
      const invalidField = event.currentTarget.querySelector<HTMLInputElement>('input:invalid');
      if (invalidField) {
        // Reveal a collapsed jump host or known_hosts path before moving focus.
        if (invalidField.closest('.advanced-fields')) setAdvanced(true);
        setInvalid(true);
        requestAnimationFrame(() => {
          invalidField.focus();
          invalidField.reportValidity();
        });
        return;
      }
      setInvalid(false);
      onConnect();
    }} data-invalid={invalid || undefined}>
      <div className="form-title">
        <h1>New connection</h1>
        <button type="button" className="quiet-button" disabled={busy} onClick={() => {
          onReset();
          setAdvanced(false);
          setInvalid(false);
          form.current?.querySelector<HTMLInputElement>('#ssh-host')?.focus();
        }}><RotateCcw size={14} /> Reset</button>
      </div>
      <p className="connection-intro">Enter your server details or paste <code>ssh user@host -p 22</code> into Host.</p>
      <fieldset disabled={busy}>
        <ConnectionFields value={value} onChange={change} tailscaleUser={tailscaleUser} />
        {value.authMethod !== 'tailscale' && (
          <div className="advanced">
            <button className="advanced-toggle" type="button" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
              <SlidersHorizontal size={16} /> Advanced settings
              <small>{jump || verify ? [jump && 'Jump host on', verify && 'Verification on'].filter(Boolean).join(' · ')
                : 'Jump host · known_hosts'}</small>
              <ChevronRight size={16} />
            </button>
            <div className="advanced-fields" hidden={!advanced}>
              <label className="toggle-row">
                <input type="checkbox" checked={!!jump} onChange={e => change({
                  jumpHost: e.target.checked ? { host: '', username: '', port: 22, password: '', authMethod: 'password' } : undefined,
                })} />
                Use SSH jump host
              </label>
              {jump && (
                <div className="jump-fields">
                  <ConnectionFields value={jump} jump
                    onChange={fields => {
                      const authMethod = fields.authMethod ?? jump.authMethod;
                      if (authMethod !== 'tailscale') change({ jumpHost: { ...jump, ...fields, authMethod } });
                    }} />
                </div>
              )}
              <label className="toggle-row">
                <input type="checkbox" checked={verify}
                  onChange={e => change({ hostVerification: e.target.checked ? 'knownHosts' : 'off' })} />
                Verify host with known_hosts
              </label>
              {verify && (
                <PathField label="known_hosts path" knownHosts placeholder="Path to known_hosts" value={value.knownHostsPath}
                  onChange={knownHostsPath => change({ knownHostsPath })} />
              )}
            </div>
          </div>
        )}
      </fieldset>
      <div className="connect-footer">
        <button type="submit" className="primary-button connect-submit" disabled={busy}>
          {busy ? <LoaderCircle className="spin" size={18} /> : <ArrowRight size={18} />}
          {busy ? 'Connecting…' : 'Connect'}
          {!busy && <kbd>Enter <CornerDownLeft size={13} /></kbd>}
        </button>
      </div>
    </form>
  );
}
