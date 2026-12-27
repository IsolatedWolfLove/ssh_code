import { Check, Copy, ExternalLink, X } from 'lucide-react';
import type { useConnections } from '../hooks/useConnections';
import api from '../lib/api';
import { ConnectionForm } from './ConnectionForm';
import { EntryDialog } from './EntryDialog';

type Connections = ReturnType<typeof useConnections>;

export function LaunchScreen({ connections, statusMessage, onDisconnect }: {
  connections: Connections;
  statusMessage: string;
  onDisconnect: () => void;
}) {
  const {
    connectionForm, setConnectionForm, connectionStatus, busyAction, savedConnections, tailscaleHosts,
    isLoadingTailscaleHosts, isLoadingSavedConnections, activeSavedConnectionId, removingSavedConnectionId,
    connect, applyTailscaleHost, loadTailscaleHosts, connectSaved, removeSavedConnection,
    openRenameSavedConnectionDialog, importSshConfig, isImportingSshConfig,
  } = connections;

  function openProfile(id: string, workspacePath?: string) {
    const profile = savedConnections.find(entry => entry.id === id);
    if (profile) void connectSaved(profile, workspacePath, true);
  }

  return (
    <main className="launch-screen">
      <div className="launch-card">
        <ConnectionForm
          value={connectionForm}
          status={connectionStatus}
          mode="launch"
          isBusy={busyAction !== null}
          savedConnections={savedConnections}
          tailscaleHosts={tailscaleHosts}
          isLoadingTailscaleHosts={isLoadingTailscaleHosts}
          isLoadingSavedConnections={isLoadingSavedConnections}
          activeSavedConnectionId={activeSavedConnectionId}
          removingSavedConnectionId={removingSavedConnectionId}
          onChange={setConnectionForm}
          onConnect={() => {
            void connect();
          }}
          onConnectTailscaleHost={(host) => {
            const nextForm = applyTailscaleHost(host);
            void connect(nextForm);
          }}
          onRefreshTailscaleHosts={() => {
            void loadTailscaleHosts();
          }}
          onConnectSaved={openProfile}
          onConnectSavedWorkspace={openProfile}
          onRemoveSaved={removeSavedConnection}
          onRenameSaved={openRenameSavedConnectionDialog}
          onImportSshConfig={importSshConfig}
          isImportingSshConfig={isImportingSshConfig}
          onDisconnect={onDisconnect}
        />
        {connectionStatus.authUrl ? (
          <div className="launch-auth-banner">
            <div className="connection-banner-copy">
              <strong>Browser login required</strong>
              <span>{connectionStatus.recoveryHint ?? statusMessage}</span>
            </div>
            <button
              type="button"
              className="secondary-button connection-banner-action"
              onClick={() => {
                void api.openExternal(connectionStatus.authUrl!);
              }}
              disabled={busyAction !== null}
            >
              <ExternalLink size={16} />
              <span>Open Login Link</span>
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export function ConnectionDialogs({ connections }: { connections: Connections }) {
  const {
    savedConnectionRenameDialog, setSavedConnectionRenameDialog, savedConnectionRenameBusy,
    closeSavedConnectionRenameDialog, submitSavedConnectionRenameDialog, tailscaleAuthDialog,
    closeTailscaleAuthDialog, copyTailscaleAuthUrl,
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
      {tailscaleAuthDialog ? (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeTailscaleAuthDialog();
            }
          }}
        >
          <section className="dialog-card tailscale-auth-dialog">
            <div className="dialog-header">
              <div>
                <h2>Tailscale Login Required</h2>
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
          </section>
        </div>
      ) : null}
    </>
  );
}
