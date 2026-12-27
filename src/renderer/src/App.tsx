import { VideoObserverWindow } from './components/VideoObserverWindow';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { ExternalLink, Info, RefreshCw } from 'lucide-react';
import { WorkspaceToolbar } from './components/WorkspaceToolbar';
import { WorkspaceHome } from './components/WorkspaceHome';
import { useWorkspaceLayout } from './hooks/useWorkspaceLayout';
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

  const layout = useWorkspaceLayout(terminalPanelRef);
  const connections = useConnections({ workspacePath, setStatusMessage, onConnected, onDisconnected });
  const {
    session, setReadyWorkspace, connectionForm, connectionStatus, currentConnectionId, setSavedConnections,
    currentSavedConnectionId, showConnectionScreen, busyAction, reconnectTarget, reconnectBusy, reconnect,
  } = connections;
  const isConnected = connectionStatus.state === 'connected';
  const fileSystemReady = connectionStatus.filesystemState === 'ready';
  const connectionDiagnosticLabel = getConnectionDiagnosticLabel(connectionStatus.diagnosticCode);

  const editor = useEditorTabs(currentConnectionId, setSelectedTreePath, setStatusMessage, connections.disconnect);
  const { tabs, activeTab, saveActiveTab } = editor;
  const ready = isConnected && fileSystemReady;
  const profile = connections.savedConnections.find(host => host.id === currentSavedConnectionId);
  const hostLabel = profile?.displayName || connectionStatus.host || connectionForm.host || 'SSH Studio';
  const openFile: typeof editor.openFile = (path, location) => {
    layout.editor.show();
    return editor.openFile(path, location);
  };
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

  const handleKeydown = useStableCallback((event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    if (document.querySelector('.dialog-backdrop, .wails-video-overlay')) return;
    const key = event.key.toLowerCase();
    if (showConnectionScreen) return;
    const terminal = event.target instanceof Element && event.target.closest('.xterm');
    if (key === 's' && !event.shiftKey && !terminal) saveActiveTab();
    else if (key === 'b' && !event.shiftKey && !terminal) layout.files.toggle();
    else if (event.code === 'Backquote' || key === '`') {
      if (event.shiftKey && isConnected) layout.openTerminal(true);
      else layout.toggleTerminal();
    } else if (event.shiftKey && key === 'f' && ready) openSearchDialog();
    else if (event.shiftKey && key === 'p') openQuickCommandsDialog();
    else if (event.shiftKey && key === 't' && isConnected && currentSavedConnectionId) openTunnelsDialog();
    else if (event.shiftKey && key === 'o' && ready) openFolderPicker();
    else if (event.shiftKey && key === 'u' && ready) handleTreeContextMenuAction('upload', getActionDirectoryPath());
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  useEffect(() => {
    window.addEventListener('keydown', handleKeydown, true);
    return () => window.removeEventListener('keydown', handleKeydown, true);
  }, [handleKeydown]);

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

  const enterDirectory = useStableCallback(async (remotePath: string): Promise<boolean> => {
    const loaded = await refreshDirectory(remotePath, true);
    if (!loaded) {
      return false;
    }

    setWorkspacePath(remotePath);
    setSelectedTreePath(remotePath);
    setExpandedDirectories(new Set([remotePath]));
    setStatusMessage(`Entered ${remotePath}`);
    return true;
  });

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

  const openFolderPicker = useStableCallback(() => {
    setFolderPickerInitialPath(getActionDirectoryPath());
  });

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

      if (action === 'open-folder' && entry.kind === 'directory') {
        void enterDirectory(entry.path);
        return;
      }

      if (action === 'copy-path') {
        void api.writeClipboardText(entry.path).then(
          () => setStatusMessage('Copied ' + entry.path),
          () => setStatusMessage('Could not copy ' + entry.path),
        );
        return;
      }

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
          <button type="button" onClick={() => void stopVisionMode()}>Close viewer</button>
          <VideoObserverWindow streamId={visionStreamId} />
        </div>
      )}
      {showConnectionScreen ? (
        <LaunchScreen connections={connections} statusMessage={statusMessage} onNewWindow={openNewWindow}
          onCommands={openQuickCommandsDialog} onDismiss={() => setStatusMessage('')} />
      ) : (
        <>
          <WorkspaceToolbar
            host={hostLabel} connected={isConnected} ready={ready} busy={!!busyAction} layout={layout}
            canTunnel={isConnected && !!currentSavedConnectionId} activeTunnels={activeTunnelCount}
            observing={visionModeActive} visionBusy={visionModeBusy} onVision={toggleVisionMode}
            onSearch={openSearchDialog} onCommands={openQuickCommandsDialog} onTunnels={openTunnelsDialog}
            onNewWindow={openNewWindow} onDisconnect={() => editor.requestClose({ kind: 'disconnect' })}
          >
            <FileMenu
              ready={ready} selectedPath={selectedEntry?.path} directory={getActionDirectoryPath()}
              canDisconnect={!busyAction} onAction={handleTreeContextMenuAction} onOpenFolder={openFolderPicker}
              onNewWindow={openNewWindow} onDisconnect={() => editor.requestClose({ kind: 'disconnect' })}
            />
          </WorkspaceToolbar>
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
          <div className="workspace-wrap">
            <PanelGroup direction="horizontal" autoSaveId="ssh-studio-horizontal">
              <Panel {...layout.files.props} id="explorer" order={1} defaultSize={23} minSize={16} maxSize={48}>
                <aside className="sidebar" inert={layout.files.hidden}>
                  {ready ? (
                    <FileTree
                      key={workspacePath}
                      onFolder={openFolderPicker}
                      onEnter={enterDirectory}
                      onRefresh={handleRefreshDirectory}
                      directory={getActionDirectoryPath()}
                      workspacePath={workspacePath}
                      entriesByDirectory={entriesByDirectory}
                      expandedDirectories={expandedDirectories}
                      loadingDirectories={loadingDirectories}
                      activeFilePath={activeTab?.path ?? null}
                      selectedPath={selectedTreePath}
                      onSelectPath={handleSelectTreePath}
                      onToggleDirectory={handleToggleDirectory}
                      onOpenFile={handleOpenFile}
                      onAction={handleTreeContextMenuAction}
                      onOpenContextMenu={handleOpenTreeContextMenu}
                    />
                  ) : (
                    <div className="sidebar-overlay">
                      <RefreshCw className={connectionStatus.filesystemState === 'loading' ? 'spin' : ''} size={16} />
                      <span>{getFileSystemStatusText(connectionStatus.filesystemState)}</span>
                    </div>
                  )}
                </aside>
              </Panel>
              <PanelResizeHandle className="panel-handle panel-handle-vertical" />
              <Panel id="working-area" order={2} minSize={40}>
                <PanelGroup direction="vertical" autoSaveId="ssh-studio-vertical">
                  <Panel {...layout.editor.props} id="editor" order={1} defaultSize={65} minSize={22}>
                    <div className="panel-contents" inert={layout.editor.hidden}>
                      <EditorPanel editor={editor} currentConnectionId={currentConnectionId}>
                        <WorkspaceHome path={workspacePath} ready={ready} connected={isConnected}
                          onFolder={openFolderPicker} onSearch={openSearchDialog}
                          onUpload={() => handleTreeContextMenuAction('upload', getActionDirectoryPath())}
                          onTerminal={() => layout.openTerminal(true)} />
                      </EditorPanel>
                    </div>
                  </Panel>
                  <PanelResizeHandle className="panel-handle panel-handle-horizontal" />
                  <Panel {...layout.shell.props} id="terminal" order={2} defaultSize={35} minSize={20}>
                    <div className="panel-contents" inert={layout.shell.hidden}>
                      <TerminalPanel
                        ref={terminalPanelRef}
                        connectionStatus={connectionStatus}
                        workspacePath={workspacePath}
                        onStatusMessage={setStatusMessage}
                        maximized={layout.editor.hidden}
                        onToggleMaximize={layout.editor.toggle}
                        onHide={layout.shell.hide}
                      />
                    </div>
                  </Panel>
                </PanelGroup>
              </Panel>
            </PanelGroup>
          </div>

          <footer className="statusbar">
            <div className="statusbar-section" role="status">
              <Info size={14} />
              <span className="status-text" title={statusMessage}>{statusMessage}</span>
            </div>
            <TransferStatus transfers={transfers} />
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
            {isConnected && <HostMetricsBar snapshot={hostMetrics} error={hostMetricsError} />}
          </footer>
        </>
      )}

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
          onRunCommand={command => {
            layout.shell.show();
            runQuickCommand(command);
          }}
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
