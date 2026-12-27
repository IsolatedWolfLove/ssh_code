import { Modal } from './Modal';
import { useEffect, useRef } from 'react';
import { AppWindow, Check, CircleAlert, Copy, ExternalLink, SquareTerminal, X } from 'lucide-react';
import { DEFAULT_CONNECTION_FORM, type useConnections } from '../hooks/useConnections';
import api from '../lib/api';
import { ConnectionForm } from './ConnectionForm';
import { HostLibrary } from './HostLibrary';
import { EntryDialog } from './EntryDialog';

type Connections = ReturnType<typeof useConnections>;

export function LaunchScreen({ connections, statusMessage, onNewWindow, onCommands, onDismiss }: {
  connections: Connections;
  statusMessage: string;
  onNewWindow: () => void;
  onCommands: () => void;
  onDismiss: () => void;
}) {
  const { connectionForm, setConnectionForm, connectionStatus, busyAction, tailscaleHosts, connect } = connections;
  const feedback = useRef<HTMLDivElement>(null);
  const notice = statusMessage && statusMessage !== 'Disconnected' && !busyAction;
  const error = connectionStatus.state === 'error';

  useEffect(() => {
    if (notice) feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [notice, statusMessage]);

  return (
    <main className="launch-screen">
      <HostLibrary connections={connections} />
      <section className="connection-pane">
        <div className="launch-tools">
          <button className="quiet-button" onClick={onCommands}><SquareTerminal size={16} /> Commands</button>
          <button className="quiet-button" onClick={onNewWindow}><AppWindow size={16} /> New window</button>
        </div>
        <div className="form-scroll">
          <div className="form-container">
            <ConnectionForm
              value={connectionForm}
              busy={!!busyAction}
              tailscaleUser={tailscaleHosts[0]?.sshUser}
              onChange={setConnectionForm}
              onReset={() => {
                setConnectionForm(DEFAULT_CONNECTION_FORM);
                onDismiss();
              }}
              onConnect={() => void connect()}
            />
            {notice && (
              <div className="connection-notice" data-error={error} ref={feedback} role={error ? 'alert' : 'status'}>
                <CircleAlert size={17} />
                <div>
                  {statusMessage}
                  {error && connectionStatus.recoveryHint && <p>{connectionStatus.recoveryHint}</p>}
                  {connectionStatus.authUrl && (
                    <button className="quiet-button" onClick={() => void api.openExternal(connectionStatus.authUrl!)}>
                      <ExternalLink size={15} /> Open login link
                    </button>
                  )}
                </div>
                <button className="icon-button" onClick={onDismiss} title="Dismiss"><X size={15} /></button>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

export function ConnectionDialogs({ connections }: { connections: Connections }) {
  const {
    savedConnectionRenameDialog, setSavedConnectionRenameDialog, savedConnectionRenameBusy,
    closeSavedConnectionRenameDialog, submitSavedConnectionRenameDialog, tailscaleAuthDialog,
    closeTailscaleAuthDialog, copyTailscaleAuthUrl, keyPrompt, retryWithPassphrase, cancelKeyPrompt,
  } = connections;
  return (
    <>
      {savedConnectionRenameDialog ? (
        <EntryDialog
          title="Rename Connection"
          description="Set a custom label for this saved connection."
          value={savedConnectionRenameDialog.value}
          submitLabel="Save Name"
          isBusy={savedConnectionRenameBusy}
          onChange={(value) => {
            setSavedConnectionRenameDialog((previous) =>
              previous
                ? {
                    ...previous,
                    value,
                  }
                : previous,
            );
          }}
          onCancel={closeSavedConnectionRenameDialog}
          onSubmit={() => {
            void submitSavedConnectionRenameDialog();
          }}
        />
      ) : null}
      {keyPrompt && (
        <Modal labelledBy="key-title" onDismiss={cancelKeyPrompt}>
          <div className="dialog-header">
            <div>
              <h2 id="key-title">Unlock SSH key</h2>
              <p>{connections.connectionForm.username}@{connections.connectionForm.host}</p>
            </div>
          </div>
          <form className="dialog-form" onSubmit={event => {
            event.preventDefault();
            const passphrase = new FormData(event.currentTarget).get('passphrase');
            if (typeof passphrase === 'string') retryWithPassphrase(passphrase);
          }}>
            <label className="dialog-field">
              <span>Private key passphrase</span>
              <input name="passphrase" type="password" autoComplete="off" required />
            </label>
            <div className="dialog-actions">
              <button type="button" className="secondary-button" onClick={cancelKeyPrompt}>Cancel</button>
              <button className="primary-button" type="submit">Connect</button>
            </div>
          </form>
        </Modal>
      )}
      {tailscaleAuthDialog ? (
        <Modal labelledBy="login-title" className="tailscale-auth-dialog" onDismiss={closeTailscaleAuthDialog}>
          <div className="dialog-header">
            <div>
              <h2 id="login-title">Tailscale Login Required</h2>
              <p>Open or copy the link below to finish Tailscale SSH verification, then come back here.</p>
            </div>
            <button
              type="button"
              className="icon-button dialog-close-button"
              onClick={closeTailscaleAuthDialog}
              aria-label="Close login dialog"
            >
              <X size={16} />
            </button>
          </div>

          <div className="dialog-form">
            <label className="dialog-field">
              <span>Login Link</span>
              <input value={tailscaleAuthDialog.url} readOnly />
            </label>
          </div>

          <div className="dialog-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                void copyTailscaleAuthUrl();
              }}
            >
              {tailscaleAuthDialog.copied ? <Check size={16} /> : <Copy size={16} />}
              <span>{tailscaleAuthDialog.copied ? 'Copied' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                void api.openExternal(tailscaleAuthDialog.url);
              }}
            >
              <ExternalLink size={16} />
              <span>Open in Browser</span>
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
