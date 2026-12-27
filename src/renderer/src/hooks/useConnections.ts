import { useEffect, useRef, useState } from 'react';
import type { ConnectInput, ConnectResult, ConnectionStatePayload, SavedConnectionSummary, TailscaleHostSummary } from '../../../shared/contracts';
import api from '../lib/api';
import { needsPrivateKeyPassphrase } from '../ssh-auth-recovery';
import { getErrorMessage, mergeWorkspacePaths, useStableCallback } from '../lib/workspace';

export const DEFAULT_CONNECTION_FORM: ConnectInput = {
  host: '',
  port: 22,
  username: '',
  authMethod: 'password',
  password: '',
  privateKeyPath: '',
  passphrase: '',
  agentSocket: '',
  hostVerification: 'off',
  knownHostsPath: '',
  jumpHost: undefined,
};

const DEFAULT_CONNECTION_STATUS: ConnectionStatePayload = {
  state: 'disconnected',
  message: 'Disconnected',
  filesystemState: 'idle',
};

interface SavedConnectionRenameDialogState {
  savedConnectionId: string;
  value: string;
}

interface ReconnectTarget {
  savedConnectionId: string;
  workspacePath?: string;
  previousConnectionId?: string | null;
}

interface TailscaleAuthDialogState {
  url: string;
  copied: boolean;
}

interface Options {
  workspacePath: string;
  setStatusMessage: (message: string) => void;
  onConnected: (result: ConnectResult, path?: string, previousId?: string | null) => void;
  onDisconnected: (manual: boolean) => void;
}

export function useConnections({ workspacePath, setStatusMessage, onConnected, onDisconnected }: Options) {
  const [connectionForm, setConnectionForm] = useState<ConnectInput>(DEFAULT_CONNECTION_FORM);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatePayload>(DEFAULT_CONNECTION_STATUS);
  const [currentConnectionId, setCurrentConnectionId] = useState<string | null>(null);
  const [currentSavedConnectionId, setCurrentSavedConnectionId] = useState<string | null>(null);
  const [showConnectionScreen, setShowConnectionScreen] = useState(true);
  const [savedConnections, setSavedConnections] = useState<SavedConnectionSummary[]>([]);
  const [tailscaleHosts, setTailscaleHosts] = useState<TailscaleHostSummary[]>([]);
  const [isLoadingTailscaleHosts, setIsLoadingTailscaleHosts] = useState(true);
  const [isLoadingSavedConnections, setIsLoadingSavedConnections] = useState(true);
  const [activeSavedConnectionId, setActiveSavedConnectionId] = useState<string | null>(null);
  const [removingSavedConnectionId, setRemovingSavedConnectionId] = useState<string | null>(null);
  const [isImportingSshConfig, setIsImportingSshConfig] = useState(false);
  const [busyAction, setBusyAction] = useState<'connecting' | 'disconnecting' | null>(null);
  const [savedConnectionRenameDialog, setSavedConnectionRenameDialog] =
    useState<SavedConnectionRenameDialogState | null>(null);
  const [savedConnectionRenameBusy, setSavedConnectionRenameBusy] = useState(false);
  const [reconnectTarget, setReconnectTarget] = useState<ReconnectTarget | null>(null);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const [keyPrompt, setKeyPrompt] = useState<ReconnectTarget | null>(null);
  const [tailscaleAuthDialog, setTailscaleAuthDialog] = useState<TailscaleAuthDialogState | null>(null);
  const disconnectingManuallyRef = useRef(false);
  const session = useRef<string | null>(null);
  const [readyWorkspace, setReadyWorkspace] = useState(false);

  const onState = useStableCallback((payload: ConnectionStatePayload) => {
    if (payload.state === 'disconnected' && payload.connectionId && session.current && payload.connectionId !== session.current) return;
    setConnectionStatus(payload);
    setStatusMessage(payload.message);

    if (payload.authUrl) {
      const authUrl = payload.authUrl;
      setTailscaleAuthDialog((previous) =>
        previous?.url === authUrl
          ? previous
          : {
              url: authUrl,
              copied: false,
            },
      );
    } else {
      setTailscaleAuthDialog(null);
    }

    if (payload.state === 'connected') {
      session.current = payload.connectionId ?? null;
      setCurrentConnectionId(payload.connectionId ?? null);
      setShowConnectionScreen(false);
      setReconnectBusy(false);
      disconnectingManuallyRef.current = false;
    }

    if (payload.state === 'disconnected') {
      const manual = disconnectingManuallyRef.current;
      session.current = null;
      setReadyWorkspace(false);
      onDisconnected(manual);
      setCurrentConnectionId(null);
      setReconnectBusy(false);
      if (!manual && currentSavedConnectionId) {
        setReconnectTarget({
          savedConnectionId: currentSavedConnectionId,
          workspacePath,
          previousConnectionId: payload.connectionId ?? currentConnectionId ?? reconnectTarget?.previousConnectionId,
        });
        setShowConnectionScreen(false);
      } else {
        setCurrentSavedConnectionId(null);
        setShowConnectionScreen(manual || !currentConnectionId);
        setSavedConnectionRenameDialog(null);
        setReconnectTarget(null);
      }
      disconnectingManuallyRef.current = false;
    }

    if (payload.state === 'error' && currentSavedConnectionId) {
      setReconnectTarget({
        savedConnectionId: currentSavedConnectionId,
        workspacePath,
        previousConnectionId: payload.connectionId ?? currentConnectionId ?? reconnectTarget?.previousConnectionId,
      });
    }
  });

  useEffect(() => api.onConnectionState(onState), [onState]);

  useEffect(() => {
    void loadSavedConnections();
    void loadTailscaleHosts(true);
  }, []);

  useEffect(() => {
    if (!readyWorkspace || connectionStatus.state !== 'connected' || !currentSavedConnectionId || workspacePath.trim() === '') {
      return;
    }

    const nextWorkspacePath = workspacePath;

    setSavedConnections((previous) =>
      previous.map((entry) =>
        entry.id === currentSavedConnectionId
          ? (() => {
              const workspacePaths = mergeWorkspacePaths(entry.workspacePaths, nextWorkspacePath);
              return {
                ...entry,
                workspacePaths,
                lastWorkspacePath: workspacePaths[0],
              };
            })()
          : entry,
      ),
    );

    void api.updateSavedConnectionWorkspace(currentSavedConnectionId, nextWorkspacePath).catch(() => {
      // Keep workspace persistence best-effort so navigation stays responsive.
    });
  }, [readyWorkspace, connectionStatus.state, currentSavedConnectionId, workspacePath]);

  function connected(result: ConnectResult, savedId: string | null, preferred?: string, previousId?: string | null) {
    setConnectionForm(previous => ({
      ...previous, password: '', passphrase: '',
      jumpHost: previous.jumpHost && { ...previous.jumpHost, password: '', passphrase: '' },
    }));
    session.current = result.connectionId;
    setCurrentConnectionId(result.connectionId);
    setCurrentSavedConnectionId(savedId);
    setReconnectTarget(savedId ? {
      savedConnectionId: savedId, workspacePath: preferred, previousConnectionId: result.connectionId,
    } : null);
    onConnected(result, preferred, previousId);
    if (result.saveWarning) setStatusMessage(result.saveWarning);
    void loadSavedConnections(true);
  }

  async function connect(override?: ConnectInput, preferredWorkspacePath?: string, previousId?: string | null): Promise<void> {
    const nextForm = override ?? connectionForm;
    if (!nextForm.host.trim() || !nextForm.username.trim()) {
      setStatusMessage('Enter a host and SSH username');
      return;
    }
    setBusyAction('connecting');
    setActiveSavedConnectionId(null);
    setStatusMessage(`Connecting to ${nextForm.host}:${nextForm.port}...`);

    try {
      const matchingSavedConnection = findMatchingSavedConnection(nextForm);
      const result = await api.connect(nextForm);
      const id = result.saveWarning ? null : result.savedConnectionId ?? matchingSavedConnection?.id ?? null;
      const path = preferredWorkspacePath ?? matchingSavedConnection?.workspacePaths[0] ?? matchingSavedConnection?.lastWorkspacePath;
      connected(result, id, path, previousId);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to connect'));
    } finally {
      setBusyAction(null);
    }
  }

  async function connectSaved(savedConnection: SavedConnectionSummary, preferredWorkspacePath?: string, useSelectedAuth = false, previousId?: string | null): Promise<void> {
    if (useSelectedAuth && connectionForm.authMethod === 'tailscale') {
      const tailscaleInput: ConnectInput = {
        ...connectionForm,
        host: savedConnection.host,
        port: 22,
        username: savedConnection.username,
        authMethod: 'tailscale',
        hostVerification: 'off',
        password: '',
        privateKeyPath: '',
        passphrase: '',
        agentSocket: '',
        jumpHost: undefined,
      };
      setConnectionForm(tailscaleInput);
      await connect(tailscaleInput, preferredWorkspacePath ?? savedConnection.workspacePaths[0]);
      return;
    }

    setBusyAction('connecting');
    setActiveSavedConnectionId(savedConnection.id);
    setStatusMessage(`Connecting to ${savedConnection.username}@${savedConnection.host}:${savedConnection.port}...`);

    try {
      const result = await api.connectSaved(savedConnection.id);
      const path = preferredWorkspacePath ?? savedConnection.workspacePaths[0] ?? savedConnection.lastWorkspacePath;
      connected(result, result.savedConnectionId ?? savedConnection.id, path, previousId);
    } catch (error) {
      const message = getErrorMessage(error, 'Unable to connect');
      setStatusMessage(message);
      try {
        const savedInput = await api.getSavedConnectionInput(savedConnection.id);
        setConnectionForm(savedInput);
        if (needsPrivateKeyPassphrase(savedInput, message)) {
          setKeyPrompt({
            savedConnectionId: savedConnection.id,
            workspacePath: preferredWorkspacePath ?? savedConnection.workspacePaths[0] ?? savedConnection.lastWorkspacePath,
            previousConnectionId: previousId,
          });
        }
      } catch {
        // Keep the original connection error if loading its settings fails.
      }
    } finally {
      setBusyAction(null);
      setActiveSavedConnectionId(null);
    }
  }

  function retryWithPassphrase(passphrase: string) {
    if (!keyPrompt) return;
    setKeyPrompt(null);
    void connect({ ...connectionForm, passphrase }, keyPrompt.workspacePath, keyPrompt.previousConnectionId);
  }

  async function disconnect(): Promise<void> {
    disconnectingManuallyRef.current = true;
    setBusyAction('disconnecting');

    try {
      await api.disconnect();
      // A second click after network loss has no live session to emit an event.
      if (!currentConnectionId || session.current === currentConnectionId) {
        onState({ ...DEFAULT_CONNECTION_STATUS, connectionId: currentConnectionId ?? undefined });
      }
    } catch (error) {
      disconnectingManuallyRef.current = false;
      setStatusMessage(getErrorMessage(error, 'Unable to disconnect'));
    } finally {
      setBusyAction(null);
    }
  }

  async function loadSavedConnections(silent = false): Promise<void> {
    setIsLoadingSavedConnections(true);

    try {
      const nextSavedConnections = await api.listSavedConnections();
      setSavedConnections(nextSavedConnections);
    } catch (error) {
      if (!silent) {
        setStatusMessage(getErrorMessage(error, 'Unable to load recent clients'));
      }
    } finally {
      setIsLoadingSavedConnections(false);
    }
  }

  async function loadTailscaleHosts(silent = false): Promise<void> {
    setIsLoadingTailscaleHosts(true);

    try {
      const nextHosts = await api.listTailscaleHosts();
      setTailscaleHosts(nextHosts);
    } catch (error) {
      if (!silent) {
        setStatusMessage(getErrorMessage(error, 'Unable to load Tailscale hosts'));
      }
    } finally {
      setIsLoadingTailscaleHosts(false);
    }
  }

  async function removeSavedConnection(savedConnectionId: string): Promise<void> {
    setRemovingSavedConnectionId(savedConnectionId);

    try {
      await api.removeSavedConnection(savedConnectionId);
      setSavedConnections((previous) => previous.filter((entry) => entry.id !== savedConnectionId));
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to remove saved client'));
    } finally {
      setRemovingSavedConnectionId(null);
    }
  }

  async function importSshConfig(): Promise<void> {
    setIsImportingSshConfig(true);
    try {
      const result = await api.importSshConfig();
      await loadSavedConnections(true);
      setStatusMessage(result.imported > 0 ? `Imported ${result.imported} SSH host${result.imported === 1 ? '' : 's'}` : `No new SSH hosts found in ${result.sourcePath}`);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to import SSH config'));
    } finally {
      setIsImportingSshConfig(false);
    }
  }

  function openRenameSavedConnectionDialog(savedConnectionId: string): void {
    const savedConnection = savedConnections.find((entry) => entry.id === savedConnectionId);
    if (!savedConnection) {
      return;
    }

    setSavedConnectionRenameDialog({
      savedConnectionId,
      value: savedConnection.displayName,
    });
  }

  function closeSavedConnectionRenameDialog(): void {
    if (savedConnectionRenameBusy) {
      return;
    }

    setSavedConnectionRenameDialog(null);
  }

  async function submitSavedConnectionRenameDialog(): Promise<void> {
    if (!savedConnectionRenameDialog) {
      return;
    }

    const nextDisplayName = savedConnectionRenameDialog.value.trim();
    if (nextDisplayName === '') {
      return;
    }

    setSavedConnectionRenameBusy(true);

    try {
      await api.renameSavedConnection(
        savedConnectionRenameDialog.savedConnectionId,
        nextDisplayName,
      );
      setSavedConnections((previous) =>
        previous.map((entry) =>
          entry.id === savedConnectionRenameDialog.savedConnectionId
            ? {
                ...entry,
                displayName: nextDisplayName,
              }
            : entry,
        ),
      );
      setSavedConnectionRenameDialog(null);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to rename saved connection'));
    } finally {
      setSavedConnectionRenameBusy(false);
    }
  }

  function findMatchingSavedConnection(input: Pick<ConnectInput, 'host' | 'port' | 'username' | 'authMethod'>): SavedConnectionSummary | null {
    const host = input.host.trim();
    const username = input.username.trim();

    return (
      savedConnections.find(
        (entry) => entry.host === host && entry.port === input.port && entry.username === username &&
          (entry.authMethod ?? 'password') === (input.authMethod ?? 'password'),
      ) ?? null
    );
  }

  function buildTailscaleForm(host: TailscaleHostSummary): ConnectInput {
    return {
      ...connectionForm,
      host: host.host,
      port: 22,
      username: connectionForm.username.trim() || host.sshUser?.trim() || '',
      authMethod: 'tailscale',
      hostVerification: 'off',
      password: '',
      privateKeyPath: '',
      passphrase: '',
      agentSocket: '',
      jumpHost: undefined,
    };
  }

  function applyTailscaleHost(host: TailscaleHostSummary): ConnectInput {
    const nextForm = buildTailscaleForm(host);
    setConnectionForm(nextForm);
    return nextForm;
  }

  async function reconnect(): Promise<void> {
    if (!reconnectTarget) {
      return;
    }

    const savedConnection = savedConnections.find((entry) => entry.id === reconnectTarget.savedConnectionId);
    if (!savedConnection) {
      setStatusMessage('Saved connection no longer exists');
      return;
    }

    setReconnectBusy(true);
    try {
      await connectSaved(savedConnection, reconnectTarget.workspacePath, false, reconnectTarget.previousConnectionId);
    } finally {
      setReconnectBusy(false);
    }
  }

  function closeTailscaleAuthDialog(): void {
    setTailscaleAuthDialog(null);
  }

  async function copyTailscaleAuthUrl(): Promise<void> {
    if (!tailscaleAuthDialog) {
      return;
    }

    try {
      await api.writeClipboardText(tailscaleAuthDialog.url);
      setTailscaleAuthDialog((previous) => (previous ? { ...previous, copied: true } : previous));
      setStatusMessage('Copied Tailscale login link');
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to copy login link'));
    }
  }

  return {
    session, setReadyWorkspace, connectionForm, setConnectionForm, connectionStatus, currentConnectionId,
    currentSavedConnectionId, showConnectionScreen, savedConnections, setSavedConnections, tailscaleHosts,
    isLoadingTailscaleHosts, isLoadingSavedConnections, activeSavedConnectionId, removingSavedConnectionId,
    isImportingSshConfig, busyAction, savedConnectionRenameDialog, setSavedConnectionRenameDialog,
    savedConnectionRenameBusy, reconnectTarget, reconnectBusy, tailscaleAuthDialog, connect, connectSaved, disconnect,
    removeSavedConnection, importSshConfig, openRenameSavedConnectionDialog, closeSavedConnectionRenameDialog,
    submitSavedConnectionRenameDialog, loadTailscaleHosts, applyTailscaleHost, reconnect, closeTailscaleAuthDialog,
    copyTailscaleAuthUrl, keyPrompt, retryWithPassphrase, cancelKeyPrompt: () => setKeyPrompt(null),
  };
}
