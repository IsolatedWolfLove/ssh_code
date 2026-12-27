import { VideoObserverWindow } from './components/VideoObserverWindow';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Camera, CircleAlert, ExternalLink, PlugZap, RefreshCw, Search, TerminalSquare } from 'lucide-react';
import { LaunchScreen, ConnectionDialogs } from './components/Connections';
import { EditorPanel } from './components/EditorPanel';
import { FileMenu, FileContextMenu, type FileAction, type TreeMenu } from './components/FileMenus';
import { useVisionMode } from './hooks/useVisionMode';
import { useHostMetrics } from './hooks/useHostMetrics';
import { useQuickCommands } from './hooks/useQuickCommands';
import { Suspense, lazy, startTransition, useEffect, useMemo, useRef, useState } from 'react';

import type { ConnectResult, ConnectionDiagnosticCode, RemoteFileSystemState, RemoteDirectoryEntry } from '../../shared/contracts';
import { EditorDialogs } from './components/EditorDialogs';
import { TransferStatus, TransferConflictDialog } from './components/TransferStatus';
import { WorkspaceSearch } from './components/WorkspaceSearch';
import { useConnections } from './hooks/useConnections';
import { useEditorTabs } from './hooks/useEditorTabs';
import { useTransfers } from './hooks/useTransfers';
import { useTunnels } from './hooks/useTunnels';
import { getErrorMessage, getParentPath, getWorkspaceName, useStableCallback } from './lib/workspace';
import { EntryDialog } from './components/EntryDialog';
import { FileTree } from './components/FileTree';
import { FolderPickerDialog } from './components/FolderPickerDialog';
import { HostMetricsBar } from './components/HostMetricsBar';
import { QuickCommandsDialog } from './components/QuickCommandsDialog';
import { TerminalPanel, type TerminalPanelHandle } from './components/TerminalPanel';
import { TunnelsDialog } from './components/TunnelsDialog';
import api from './lib/api';

const LanguageStatus = lazy(() => import('./components/LanguageStatus'));

type EntryDialogState =
  | {
      mode: 'create';
      entryKind: 'directory' | 'file';
      parentPath: string;
      value: string;
    }
  | {
      mode: 'rename';
      entry: RemoteDirectoryEntry;
      value: string;
    };

function getFileSystemStatusText(filesystemState: RemoteFileSystemState | undefined): string {
  switch (filesystemState) {
    case 'loading':
      return 'Preparing files';
    case 'ready':
      return 'Files ready';
    case 'error':
      return 'Files unavailable';
    default:
      return 'Files idle';
  }
}

function getConnectionDiagnosticLabel(code: ConnectionDiagnosticCode | undefined): string | null {
  switch (code) {
    case 'wrongPassword':
      return 'Password incorrect';
    case 'hostUnreachable':
      return 'Host unreachable';
    case 'knownHosts':
      return 'Host key mismatch';
    case 'privateKey':
      return 'Private key issue';
    case 'authenticationFailed':
      return 'Authentication failed';
    default:
      return null;
  }
}

export function App() {
  const [rootPath, setRootPath] = useState('/');
  const [workspacePath, setWorkspacePath] = useState('/');
  const [entriesByDirectory, setEntriesByDirectory] = useState<Record<string, RemoteDirectoryEntry[]>>({});
  const [expandedDirectories, setExpandedDirectories] = useState<Set<string>>(new Set());
  const [loadingDirectories, setLoadingDirectories] = useState<Set<string>>(new Set());
  const [selectedTreePath, setSelectedTreePath] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('Disconnected');
  const [entryDialog, setEntryDialog] = useState<EntryDialogState | null>(null);
  const [entryDialogBusy, setEntryDialogBusy] = useState(false);
  const [folderPickerInitialPath, setFolderPickerInitialPath] = useState<string | null>(null);
  const [folderPickerBusy, setFolderPickerBusy] = useState(false);
  const [treeContextMenu, setTreeContextMenu] = useState<TreeMenu | null>(null);
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);
  const directoryLoadPromisesRef = useRef(new Map<string, Promise<boolean>>());
  const idlePrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWorkspacePathRef = useRef<string | null>(null);
  const terminalPanelRef = useRef<TerminalPanelHandle | null>(null);

  const connections = useConnections({ workspacePath, setStatusMessage, onConnected, onDisconnected });
  const {
    session, setReadyWorkspace, connectionForm, connectionStatus, currentConnectionId, setSavedConnections,
    currentSavedConnectionId, showConnectionScreen, busyAction, reconnectTarget, reconnectBusy, reconnect,
  } = connections;
  const isConnected = connectionStatus.state === 'connected';
  const fileSystemReady = connectionStatus.filesystemState === 'ready';
  const connectionDiagnosticLabel = getConnectionDiagnosticLabel(connectionStatus.diagnosticCode);

  const editor = useEditorTabs(currentConnectionId, setSelectedTreePath, setStatusMessage, connections.disconnect);
  const { tabs, activeTab, autoSaveEnabled, setAutoSaveEnabled, openFile, saveActiveTab } = editor;
  const { hostMetrics, hostMetricsError } = useHostMetrics(currentConnectionId, workspacePath);
  const { visionModeActive, visionStreamId, visionModeBusy, stopVisionMode, toggleVisionMode } =
    useVisionMode(currentConnectionId, session, setStatusMessage);
  const {
    quickCommandsDialogOpen, setQuickCommandsDialogOpen, quickCommands, openQuickCommandsDialog,
    addQuickCommand, deleteQuickCommand, runQuickCommand,
  } = useQuickCommands(terminalPanelRef, setStatusMessage);
  const onOpenLocation = useStableCallback((path: string, line: number, column: number) => openFile(path, { line, column }));
  const transfers = useTransfers({
    connectionId: currentConnectionId, host: connectionStatus.host || connectionForm.host || currentConnectionId || '',
    setStatusMessage, refreshDirectory, onDeleted, canDelete,
  });
  const { uploadToDirectory, downloadEntry, deleteEntry, queueIdleDownload } = transfers;
  const {
    activeTunnelCount, openTunnelsDialog, tunnelsDialogOpen, setTunnelsDialogOpen, tunnelSnapshots,
    tunnelDialogLoading, tunnelSaveBusy, busyTunnelIds, saveTunnel, deleteTunnel, startTunnel, stopTunnel,
  } = useTunnels(currentSavedConnectionId, isConnected, setSavedConnections, setStatusMessage);

  function onConnected(result: ConnectResult, path?: string, previousId?: string | null) {
    if (previousId) editor.remapSession(previousId, result.connectionId);
    void initializeRemoteState(result, path);
  }

  function onDisconnected(manual: boolean) {
    if (manual) editor.resetTabs();
    directoryLoadPromisesRef.current.clear();
    pendingWorkspacePathRef.current = null;
    setLoadingDirectories(new Set());
    setEntriesByDirectory({});
    setExpandedDirectories(new Set());
    setSelectedTreePath(null);
    setTreeContextMenu(null);
    setEntryDialog(null);
    setFolderPickerInitialPath(null);
    setSearchDialogOpen(false);
    setQuickCommandsDialogOpen(false);
  }

  const workspaceName = getWorkspaceName(workspacePath);
  const selectedEntry = useMemo(
    () => {
      if (selectedTreePath === workspacePath) {
        return {
          name: workspaceName,
          path: workspacePath,
          kind: 'directory' as const,
        };
      }

      return (
        Object.values(entriesByDirectory)
          .flat()
          .find((entry) => entry.path === selectedTreePath) ?? null
      );
    },
    [entriesByDirectory, selectedTreePath, workspaceName, workspacePath],
  );
  useEffect(() => {
    if (connectionStatus.state !== 'connected' || connectionStatus.filesystemState !== 'ready') {
      return;
    }

    const pendingWorkspacePath = pendingWorkspacePathRef.current;
    if (!pendingWorkspacePath) {
      return;
    }

    pendingWorkspacePathRef.current = null;
    void initializeRemoteState(
      {
        connectionId: connectionStatus.connectionId ?? currentConnectionId ?? '',
        homeDir: connectionStatus.homeDir,
        filesystemState: 'ready',
      },
      pendingWorkspacePath,
    );
  }, [connectionStatus, currentConnectionId]);

  useEffect(() => {
    function handleKeydown(event: KeyboardEvent): void {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        saveActiveTab();
        return;
      }

      if (event.shiftKey && key === 'f' && !showConnectionScreen) {
        event.preventDefault();
        setSearchDialogOpen(true);
        return;
      }

      if (event.shiftKey && key === 'p' && !showConnectionScreen) {
        event.preventDefault();
        setQuickCommandsDialogOpen(true);
        return;
      }

      if (event.shiftKey && key === 't' && !showConnectionScreen) {
        event.preventDefault();
        openTunnelsDialog();
      }
    }

    window.addEventListener('keydown', handleKeydown);
    return () => {
      window.removeEventListener('keydown', handleKeydown);
    };
  }, [connectionStatus.state, currentSavedConnectionId, saveActiveTab, showConnectionScreen]);

  async function initializeRemoteState(
    result: ConnectResult,
    preferredWorkspacePath?: string,
  ): Promise<void> {
    const resolvedHomeDir = result.homeDir?.trim() || connectionStatus.homeDir?.trim();
    if (!resolvedHomeDir) {
      pendingWorkspacePathRef.current = preferredWorkspacePath?.trim() || null;
      return;
    }

    const nextWorkspacePath = preferredWorkspacePath?.trim() || resolvedHomeDir;

    if (result.filesystemState !== 'ready') {
      pendingWorkspacePathRef.current = nextWorkspacePath;
      setStatusMessage('Connected. Preparing remote files...');
      return;
    }

    if (result.connectionId !== session.current) return;
    setReadyWorkspace(true);
    setRootPath(resolvedHomeDir);
    setWorkspacePath(nextWorkspacePath);
    setSelectedTreePath(nextWorkspacePath);
    setEntriesByDirectory({});
    setExpandedDirectories(new Set([nextWorkspacePath]));
    void api.startAutomaticMediaCache(nextWorkspacePath).catch(() => {
      // Preview warming is opportunistic and must never block opening a workspace.
    });

    const loaded = await refreshDirectory(nextWorkspacePath, true);
    if (result.connectionId !== session.current || loaded || nextWorkspacePath === resolvedHomeDir) {
      return;
    }

    setWorkspacePath(resolvedHomeDir);
    setSelectedTreePath(resolvedHomeDir);
    setExpandedDirectories(new Set([resolvedHomeDir]));
    void api.startAutomaticMediaCache(resolvedHomeDir).catch(() => undefined);
    await refreshDirectory(resolvedHomeDir, true);
  }

  async function refreshDirectory(remotePath: string, forceExpand = false): Promise<boolean> {
    const owner = session.current;
    if (!owner) return false;
    const existingTask = directoryLoadPromisesRef.current.get(remotePath);
    if (existingTask) {
      return existingTask;
    }

    const task = (async () => {
      setLoadingDirectories((previous) => {
        const next = new Set(previous);
        next.add(remotePath);
        return next;
      });

      try {
        const entries = await api.readDir(remotePath);
        if (owner !== session.current) return false;
        startTransition(() => {
          setEntriesByDirectory((previous) => ({
            ...previous,
            [remotePath]: entries,
          }));

          if (forceExpand) {
            setExpandedDirectories((previous) => {
              const next = new Set(previous);
              next.add(remotePath);
              return next;
            });
          }
        });
        return true;
      } catch (error) {
        if (owner === session.current) {
          setStatusMessage(getErrorMessage(error, `Unable to read ${remotePath}`));
        }
        return false;
      } finally {
        if (owner === session.current) {
          directoryLoadPromisesRef.current.delete(remotePath);
          setLoadingDirectories((previous) => {
            const next = new Set(previous);
            next.delete(remotePath);
            return next;
          });
        }
      }
    })();

    directoryLoadPromisesRef.current.set(remotePath, task);
    return task;
  }

  async function toggleDirectory(remotePath: string): Promise<void> {
    setSelectedTreePath(remotePath);
    const expanded = expandedDirectories.has(remotePath);
    if (expanded) {
      setExpandedDirectories((previous) => {
        const next = new Set(previous);
        next.delete(remotePath);
        return next;
      });
      return;
    }

    setExpandedDirectories((previous) => {
      const next = new Set(previous);
      next.add(remotePath);
      return next;
    });

    if (!entriesByDirectory[remotePath]) {
      await refreshDirectory(remotePath);
    }
  }

  async function enterDirectory(remotePath: string): Promise<boolean> {
    const loaded = await refreshDirectory(remotePath, true);
    if (!loaded) {
      return false;
    }

    setWorkspacePath(remotePath);
    setSelectedTreePath(remotePath);
    setExpandedDirectories(new Set([remotePath]));
    setStatusMessage(`Entered ${remotePath}`);
    return true;
  }

  async function openNewWindow(): Promise<void> {

    try {
      await api.openNewWindow();
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to open a new connection window'));
    }
  }

  async function createEntry(parentPath: string, kind: 'directory' | 'file', rawName: string): Promise<void> {
    const name = rawName.trim();
    if (name === '') {
      return;
    }

    if (name.includes('/')) {
      throw new Error('Names cannot contain "/"');
    }

    if (!currentConnectionId) return;
    const entry = await api.createEntry({ parentPath, name, kind }, currentConnectionId);
    if (session.current !== currentConnectionId) return;
    await refreshDirectory(parentPath, true);
    if (session.current !== currentConnectionId) return;
    setSelectedTreePath(entry.path);
    setStatusMessage(`Created ${entry.path}`);

    if (entry.kind === 'file') {
      await openFile(entry.path);
    }
  }

  async function renameEntry(entry: RemoteDirectoryEntry, rawNextName: string): Promise<void> {
    const nextName = rawNextName.trim();
    if (nextName === '' || nextName === entry.name) {
      return;
    }

    if (nextName.includes('/')) {
      throw new Error('Names cannot contain "/"');
    }

    const parentPath = getParentPath(entry.path);
    if (!currentConnectionId) return;
    const renamed = await api.renameEntry({ path: entry.path, nextName }, currentConnectionId);
    if (session.current !== currentConnectionId) return;
    await refreshDirectory(parentPath, true);
    if (session.current !== currentConnectionId) return;
    setSelectedTreePath(renamed.path);
    setStatusMessage(`Renamed to ${renamed.path}`);

    editor.renameTabs(entry.path, renamed.path);
    if (workspacePath === entry.path && renamed.kind === 'directory') {
      setWorkspacePath(renamed.path);
    }
  }

  function canDelete(path: string): boolean {
    if (path === '/') {
      setStatusMessage('Cannot delete the remote root directory');
      return false;
    }
    const hasEdits = tabs.some(tab => tab.connectionId === currentConnectionId &&
      (tab.path === path || tab.path.startsWith(`${path}/`)) &&
      (tab.content !== tab.savedContent || tab.isSaving));
    if (hasEdits) setStatusMessage('Save or close edited files before deleting them');
    return !hasEdits;
  }

  async function onDeleted(path: string) {
    editor.removeDeletedTabs(path);
    const parentPath = path === workspacePath ? rootPath : getParentPath(path);
    await refreshDirectory(parentPath, true);
    if (session.current !== currentConnectionId) return;
    if (path === workspacePath) setWorkspacePath(rootPath);
    setSelectedTreePath(parentPath);
    setStatusMessage(`Deleted ${path}`);
  }

  function openSearchDialog() {
    if (isConnected && fileSystemReady) setSearchDialogOpen(true);
  }

  function openCreateEntryDialog(parentPath: string, kind: 'directory' | 'file'): void {
    setEntryDialog({
      mode: 'create',
      entryKind: kind,
      parentPath,
      value: kind === 'directory' ? 'new-folder' : 'untitled.txt',
    });
  }

  function openRenameEntryDialog(entry: RemoteDirectoryEntry): void {
    setEntryDialog({
      mode: 'rename',
      entry,
      value: entry.name,
    });
  }

  function openFolderPicker(): void {
    setFolderPickerInitialPath(getActionDirectoryPath());
  }

  function closeFolderPicker(): void {
    if (folderPickerBusy) {
      return;
    }

    setFolderPickerInitialPath(null);
  }

  async function submitFolderPicker(remotePath: string): Promise<void> {
    setFolderPickerBusy(true);

    try {
      const entered = await enterDirectory(remotePath);
      if (entered) {
        setFolderPickerInitialPath(null);
      }
    } finally {
      setFolderPickerBusy(false);
    }
  }

  function closeEntryDialog(): void {
    if (entryDialogBusy) {
      return;
    }

    setEntryDialog(null);
  }

  async function submitEntryDialog(): Promise<void> {
    if (!entryDialog) {
      return;
    }

    const nextValue = entryDialog.value.trim();
    if (nextValue === '') {
      return;
    }

    setEntryDialogBusy(true);

    try {
      if (entryDialog.mode === 'create') {
        await createEntry(entryDialog.parentPath, entryDialog.entryKind, nextValue);
      } else {
        await renameEntry(entryDialog.entry, nextValue);
      }

      setEntryDialog(null);
    } catch (error) {
      const fallback =
        entryDialog.mode === 'create'
          ? `Unable to create ${entryDialog.entryKind === 'directory' ? 'folder' : 'file'} in ${entryDialog.parentPath}`
          : `Unable to rename ${entryDialog.entry.path}`;
      setStatusMessage(getErrorMessage(error, fallback));
    } finally {
      setEntryDialogBusy(false);
    }
  }


  useEffect(() => {
    if (!fileSystemReady) {
      if (idlePrefetchTimerRef.current) {
        clearTimeout(idlePrefetchTimerRef.current);
        idlePrefetchTimerRef.current = null;
      }
      return;
    }

    const currentEntries = entriesByDirectory[workspacePath] ?? [];
    const prefetchCandidates = currentEntries
      .filter((entry) => entry.kind === 'directory' && !entriesByDirectory[entry.path])
      .slice(0, 4);

    if (prefetchCandidates.length === 0) {
      return;
    }

    idlePrefetchTimerRef.current = setTimeout(() => {
      idlePrefetchTimerRef.current = null;
      for (const entry of prefetchCandidates) {
        void refreshDirectory(entry.path);
      }
    }, 400);

    return () => {
      if (idlePrefetchTimerRef.current) {
        clearTimeout(idlePrefetchTimerRef.current);
        idlePrefetchTimerRef.current = null;
      }
    };
  }, [entriesByDirectory, fileSystemReady, workspacePath]);

  function getActionDirectoryPath(): string {
    if (selectedEntry?.kind === 'directory') {
      return selectedEntry.path;
    }

    if (selectedEntry?.kind === 'file') {
      return getParentPath(selectedEntry.path);
    }

    return workspacePath;
  }

  const handleSelectTreePath = useStableCallback((remotePath: string) => {
    setSelectedTreePath(remotePath);
  });
  const handleToggleDirectory = useStableCallback((remotePath: string) => {
    void toggleDirectory(remotePath);
  });
  const handleOpenFile = useStableCallback((remotePath: string) => {
    void openFile(remotePath);
  });
  const handleRefreshDirectory = useStableCallback((remotePath: string) => {
    void refreshDirectory(remotePath, true);
  });
  const handleOpenTreeContextMenu = useStableCallback(
    (remotePath: string, kind: 'directory' | 'file', position: { x: number; y: number }) => {
      setTreeContextMenu({
        path: remotePath,
        kind,
        x: position.x,
        y: position.y,
      });
    },
  );
  const handleTreeContextMenuAction = useStableCallback(
    (
      action: FileAction,
      path: string,
    ) => {
      setTreeContextMenu(null);
      const entry =
        path === workspacePath
          ? ({
              path: workspacePath,
              name: workspaceName,
              kind: 'directory',
            } satisfies RemoteDirectoryEntry)
          : Object.values(entriesByDirectory)
              .flat()
              .find((item) => item.path === path);

      if (!entry) {
        return;
      }

      setSelectedTreePath(entry.path);

      if (action === 'upload' && entry.kind === 'directory') {
        void uploadToDirectory(entry.path).catch((error) => {
          setStatusMessage(getErrorMessage(error, `Unable to upload into ${entry.path}`));
        });
        return;
      }

      if (action === 'download') {
        void downloadEntry(entry).catch((error) => {
          setStatusMessage(getErrorMessage(error, `Unable to download ${entry.path}`));
        });
        return;
      }

      if (action === 'idle-download') {
        void queueIdleDownload(entry);
        return;
      }

      if (action === 'rename') {
        openRenameEntryDialog(entry);
        return;
      }

      if (action === 'delete') {
        void deleteEntry(entry).catch((error) => {
          setStatusMessage(getErrorMessage(error, `Unable to delete ${entry.path}`));
        });
        return;
      }

      if (action === 'create-file' && entry.kind === 'directory') {
        openCreateEntryDialog(entry.path, 'file');
        return;
      }

      if (action === 'create-folder' && entry.kind === 'directory') {
        openCreateEntryDialog(entry.path, 'directory');
      }
    },
  );

  const entryDialogMeta =
    entryDialog?.mode === 'rename'
      ? {
          title: 'Rename',
          description: entryDialog.entry.path,
          submitLabel: 'Rename',
        }
      : entryDialog
        ? {
            title: entryDialog.entryKind === 'directory' ? 'New Folder' : 'New File',
            description: `Create in ${entryDialog.parentPath}`,
            submitLabel: entryDialog.entryKind === 'directory' ? 'Create Folder' : 'Create File',
          }
        : null;

  return (
    <div className="app-shell">
      {visionStreamId && Boolean((window as unknown as { go?: unknown }).go) && (
        <div className="wails-video-overlay">
          <button type="button" onClick={() => void stopVisionMode()}>关闭视频</button>
          <VideoObserverWindow streamId={visionStreamId} />
        </div>
      )}
      <header className="topbar">
        <div className="menu-bar">
          <div className="menu-bar-left">
            <div className="product-name">SSH Studio</div>
            <FileMenu
              ready={isConnected && fileSystemReady}
              selectedPath={selectedEntry?.path}
              directory={getActionDirectoryPath()}
              canDisconnect={!showConnectionScreen && !busyAction}
              onAction={handleTreeContextMenuAction}
              onOpenFolder={openFolderPicker}
              onNewWindow={openNewWindow}
              onDisconnect={() => editor.requestClose({ kind: 'disconnect' })}
            />
            <button
              type="button"
              className="menu-button topbar-tool-button"
              disabled={!isConnected || !fileSystemReady}
              onClick={() => {
                openSearchDialog();
              }}
              title="Global Search (Ctrl/Cmd+Shift+F)"
            >
              <Search size={13} />
              <span>Search</span>
            </button>
            <button
              type="button"
              className="menu-button topbar-tool-button"
              onClick={() => {
                openQuickCommandsDialog();
              }}
              title="Quick Commands (Ctrl/Cmd+Shift+P)"
            >
              <TerminalSquare size={13} />
              <span>Commands</span>
            </button>
            <button
              type="button"
              className="menu-button topbar-tool-button"
              disabled={!isConnected || !currentSavedConnectionId}
              onClick={() => {
                openTunnelsDialog();
              }}
              title="Tunnels (Ctrl/Cmd+Shift+T)"
            >
              <PlugZap size={13} />
              <span>Tunnels</span>
            </button>
            <button
              type="button"
              className={`menu-button topbar-tool-button vision-mode-button${visionModeActive ? ' vision-mode-active' : ''}`}
              disabled={!isConnected || visionModeBusy}
              onClick={() => {
                void toggleVisionMode();
              }}
              title="开启后会在远程主机上启动虚拟显示，并向所有已打开终端注入 DISPLAY 环境变量，无需修改视觉代码本身"
            >
              <Camera size={13} />
              <span>{visionModeActive ? '停止视觉观测' : '视觉观测'}</span>
            </button>
          </div>

          <div className="menu-bar-center" title={workspacePath}>
            {isConnected ? workspaceName : 'No folder open'}
          </div>
        </div>

        <div className="status-cluster">
          {isConnected ? <HostMetricsBar snapshot={hostMetrics} error={hostMetricsError} /> : null}
          <span className={`state-badge state-${connectionStatus.state}`}>{connectionStatus.state}</span>
          {connectionDiagnosticLabel ? <span className="status-diagnostic">{connectionDiagnosticLabel}</span> : null}
          <span className="status-text">{statusMessage}</span>
          {reconnectTarget && !isConnected ? (
            <button
              type="button"
              className="status-action-button"
              onClick={() => {
                void reconnect();
              }}
              disabled={reconnectBusy || busyAction !== null}
              title={connectionStatus.recoveryHint ?? 'Reconnect using the last saved connection'}
            >
              {reconnectBusy ? <RefreshCw className="spin" size={14} /> : <RefreshCw size={14} />}
              <span>Reconnect</span>
            </button>
          ) : null}
        </div>
      </header>

      {showConnectionScreen ? (
        <LaunchScreen
          connections={connections}
          statusMessage={statusMessage}
          onDisconnect={() => editor.requestClose({ kind: 'disconnect' })}
        />
      ) : (
      <PanelGroup direction="vertical" className="app-panels">
        {connectionStatus.state !== 'connected' ? (
          <section className="connection-banner">
            <div className="connection-banner-copy">
              <strong>{connectionDiagnosticLabel ?? connectionStatus.state}</strong>
              <span>{connectionStatus.recoveryHint ?? statusMessage}</span>
            </div>
            <div className="connection-banner-actions">
              {connectionStatus.authUrl ? (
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
              ) : null}
              {reconnectTarget ? (
                <button
                  type="button"
                  className="primary-button connection-banner-action"
                  onClick={() => {
                    void reconnect();
                  }}
                  disabled={reconnectBusy || busyAction !== null}
                >
                  {reconnectBusy ? <RefreshCw className="spin" size={16} /> : <RefreshCw size={16} />}
                  <span>Reconnect</span>
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
        <Panel defaultSize={72} minSize={46}>
          <PanelGroup direction="horizontal">
            <Panel defaultSize={18} minSize={14} maxSize={24}>
              <aside className="sidebar">
                <div className="sidebar-toolbar">
                  <div className="section-heading">
                    <span>{workspaceName}</span>
                    <label className="toggle-row" title="Auto save changes after a short delay">
                      <input
                        type="checkbox"
                        checked={autoSaveEnabled}
                        onChange={(event) => {
                          setAutoSaveEnabled(event.target.checked);
                        }}
                      />
                      <span>Auto Save</span>
                    </label>
                  </div>
                </div>

                <FileTree
                  workspacePath={workspacePath}
                  entriesByDirectory={entriesByDirectory}
                  expandedDirectories={expandedDirectories}
                  loadingDirectories={loadingDirectories}
                  activeFilePath={activeTab?.path ?? null}
                  selectedPath={selectedTreePath}
                  onSelectPath={handleSelectTreePath}
                  onToggleDirectory={handleToggleDirectory}
                  onOpenFile={handleOpenFile}
                  onRefreshDirectory={handleRefreshDirectory}
                  onOpenContextMenu={handleOpenTreeContextMenu}
                />
                {!fileSystemReady ? (
                  <div className="sidebar-overlay">
                    <RefreshCw className={connectionStatus.filesystemState === 'loading' ? 'spin' : ''} size={16} />
                    <span>{getFileSystemStatusText(connectionStatus.filesystemState)}</span>
                  </div>
                ) : null}
              </aside>
            </Panel>

            <PanelResizeHandle className="panel-handle panel-handle-vertical" />

            <Panel minSize={30}>
              <EditorPanel editor={editor} currentConnectionId={currentConnectionId} />
            </Panel>
          </PanelGroup>
        </Panel>

        <PanelResizeHandle className="panel-handle panel-handle-horizontal" />

        <Panel defaultSize={28} minSize={16}>
          <TerminalPanel
            ref={terminalPanelRef}
            connectionStatus={connectionStatus}
            workspacePath={workspacePath}
            onStatusMessage={setStatusMessage}
          />
        </Panel>
      </PanelGroup>
      )}

      <footer className="statusbar">
        <div className="statusbar-section">
          <CircleAlert size={14} />
          <span>{statusMessage}</span>
        </div>
        <TransferStatus transfers={transfers} />
        <div className="statusbar-section">
          <span>{getFileSystemStatusText(connectionStatus.filesystemState)}</span>
        </div>
        <div className="statusbar-section">
          <span>{autoSaveEnabled ? 'Auto Save On' : 'Auto Save Off'}</span>
        </div>
        {tabs.some(tab => tab.kind === 'text') ? (
          <Suspense fallback={null}>
            <LanguageStatus
              connectionId={currentConnectionId}
              connected={isConnected}
              workspacePath={workspacePath}
              tabs={tabs}
              onOpenLocation={onOpenLocation}
            />
          </Suspense>
        ) : null}
        <div className="statusbar-section">
          <span>{activeTunnelCount} tunnel{activeTunnelCount === 1 ? '' : 's'} active</span>
        </div>
        <div className="statusbar-section">
          <span>{activeTab ? activeTab.path : 'No active file'}</span>
        </div>
      </footer>

      {entryDialog && entryDialogMeta ? (
        <EntryDialog
          title={entryDialogMeta.title}
          description={entryDialogMeta.description}
          value={entryDialog.value}
          submitLabel={entryDialogMeta.submitLabel}
          isBusy={entryDialogBusy}
          onChange={(value) => {
            setEntryDialog((previous) => (previous ? { ...previous, value } : previous));
          }}
          onCancel={closeEntryDialog}
          onSubmit={() => {
            void submitEntryDialog();
          }}
        />
      ) : null}

      {folderPickerInitialPath ? (
        <FolderPickerDialog
          initialPath={folderPickerInitialPath}
          homePath={rootPath}
          isBusy={folderPickerBusy}
          onReadDirectory={api.readDir}
          onCancel={closeFolderPicker}
          onConfirm={(remotePath) => {
            void submitFolderPicker(remotePath);
          }}
        />
      ) : null}

      {searchDialogOpen && currentConnectionId && fileSystemReady ? (
        <WorkspaceSearch
          key={`${currentConnectionId}:${workspacePath}`}
          connectionId={currentConnectionId}
          workspacePath={workspacePath}
          openFile={openFile}
          onClose={() => setSearchDialogOpen(false)}
          setStatusMessage={setStatusMessage}
        />
      ) : null}

      {quickCommandsDialogOpen ? (
        <QuickCommandsDialog
          commands={quickCommands}
          isConnected={isConnected}
          workspacePath={workspacePath}
          onAddCommand={addQuickCommand}
          onDeleteCommand={deleteQuickCommand}
          onRunCommand={runQuickCommand}
          onClose={() => {
            setQuickCommandsDialogOpen(false);
          }}
        />
      ) : null}

      {tunnelsDialogOpen ? (
        <TunnelsDialog
          tunnels={tunnelSnapshots}
          isConnected={isConnected}
          isLoading={tunnelDialogLoading}
          isSaving={tunnelSaveBusy}
          busyTunnelIds={busyTunnelIds}
          workspacePath={workspacePath}
          onSaveTunnel={saveTunnel}
          onDeleteTunnel={deleteTunnel}
          onStartTunnel={startTunnel}
          onStopTunnel={stopTunnel}
          onClose={() => {
            setTunnelsDialogOpen(false);
          }}
        />
      ) : null}

      {treeContextMenu && (
        <FileContextMenu
          menu={treeContextMenu}
          onClose={() => setTreeContextMenu(null)}
          onAction={handleTreeContextMenuAction}
        />
      )}
      <ConnectionDialogs connections={connections} />

      <TransferConflictDialog transfers={transfers} />
      <EditorDialogs editor={editor} />

    </div>
  );
}
