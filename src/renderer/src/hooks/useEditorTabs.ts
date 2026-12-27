import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorTabItem } from '../components/EditorTabs';
import { buildImageDataUrl, isImagePath } from '../components/ImagePreview';
import api from '../lib/api';
import { buildTabId, getErrorMessage, remapPathAfterRename, useStableCallback } from '../lib/workspace';

// Long enough that a training job writing plots produces a new frame between
// reloads, short enough to feel live.
const IMAGE_AUTO_REFRESH_INTERVAL_MS = 3000;

function remapTabsToConnection(
  tabs: EditorTabItem[],
  previousConnectionId: string | null,
  nextConnectionId: string,
): EditorTabItem[] {
  if (!previousConnectionId) {
    return tabs;
  }

  return tabs.map((tab) =>
    tab.connectionId === previousConnectionId
      ? {
          ...tab,
          id: buildTabId(nextConnectionId, tab.path),
          connectionId: nextConnectionId,
          isSaving: false,
        }
      : tab,
  );
}

async function buildTextTab(connectionId: string, remotePath: string): Promise<EditorTabItem> {
  const file = await api.readFile(remotePath);

  return {
    id: buildTabId(connectionId, remotePath),
    connectionId,
    path: file.path,
    name: remotePath.split('/').pop() || remotePath,
    content: file.content,
    savedContent: file.content,
    revision: file.revision,
    isSaving: false,
    autosaveRevision: 0,
    kind: file.tailPreview ? 'tail' : 'text',
  };
}

/**
 * Images are read as raw bytes and shown in a preview tab. Their `content` is
 * left empty so the dirty/save paths treat them as clean and read-only.
 */
async function buildImageTab(connectionId: string, remotePath: string): Promise<EditorTabItem> {
  const file = await api.readBinaryFile({ path: remotePath });

  return {
    id: buildTabId(connectionId, remotePath),
    connectionId,
    path: file.path,
    name: remotePath.split('/').pop() || remotePath,
    content: '',
    savedContent: '',
    isSaving: false,
    autosaveRevision: 0,
    kind: 'image',
    imageDataUrl: buildImageDataUrl(file.path, file.base64),
    byteLength: file.byteLength,
    modifiedAt: file.modifiedAt,
  };
}


type CloseAction = { kind: 'tab'; id: string } | { kind: 'disconnect' } | { kind: 'window' };
const dirty = (tab: EditorTabItem) => tab.content !== tab.savedContent;

export function useEditorTabs(
  currentConnectionId: string | null,
  setSelectedTreePath: (path: string) => void,
  setStatusMessage: (message: string) => void,
  disconnect: () => Promise<void>,
) {
  const [tabs, setTabs] = useState<EditorTabItem[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [editorRevealTarget, setEditorRevealTarget] = useState<{ tabId: string; line: number; column: number } | null>(null);
  const [imageAutoRefresh, setImageAutoRefresh] = useState(false);
  const [reloadingImagePath, setReloadingImagePath] = useState<string | null>(null);
  const autoSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [activeTabId, tabs],
  );

  const [pendingClose, setPendingClose] = useState<CloseAction | null>(null);
  const [closing, setClosing] = useState(false);
  const [conflictId, setConflictId] = useState<string | null>(null);
  const conflict = tabs.find(tab => tab.id === conflictId && tab.conflict);
  const owner = useRef(currentConnectionId);
  owner.current = currentConnectionId;
  const latest = useRef(tabs);
  latest.current = tabs;
  const opening = useRef(new Map<string, Promise<EditorTabItem>>());
  const saving = useRef(new Map<string, Promise<boolean>>());
  const hasChanges = tabs.some(tab => dirty(tab) || tab.isSaving);

  useEffect(() => {
    void api.setUnsavedChanges?.(hasChanges).catch(() => undefined);
    if (!hasChanges || api.onWindowCloseRequest) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasChanges]);
  useEffect(() => api.onWindowCloseRequest?.(() => setPendingClose({ kind: 'window' })), []);
  useEffect(() => () => clearAllAutoSaveTimers(), []);

  const saveActiveTab = useStableCallback(() => {
    if (!activeTabId) {
      return;
    }

    void saveTab(activeTabId);
  });

  // Only the visible image tab is polled: a training run can be writing dozens of
  // plots, and refreshing hidden tabs would transfer them all for nothing.
  useEffect(() => {
    if (!imageAutoRefresh || !activeTabId || activeTab?.kind !== 'image') {
      return;
    }

    const tabId = activeTabId;
    const timer = setInterval(() => {
      void reloadImageTab(tabId);
    }, IMAGE_AUTO_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [activeTab?.kind, activeTabId, imageAutoRefresh, tabs, currentConnectionId]);

  useEffect(() => {
    for (const tab of tabs) {
      const dirty = tab.content !== tab.savedContent;

      if (pendingClose || tab.conflict || tab.saveError || !autoSaveEnabled || !dirty || tab.isSaving || tab.connectionId !== currentConnectionId) {
        clearAutoSaveTimer(tab.id);
        continue;
      }

      if (autoSaveTimersRef.current[tab.id]) {
        continue;
      }

      autoSaveTimersRef.current[tab.id] = setTimeout(() => {
        delete autoSaveTimersRef.current[tab.id];
        void autoSave(tab.id, tab.autosaveRevision);
      }, 900);
    }

    for (const tabId of Object.keys(autoSaveTimersRef.current)) {
      const tab = tabs.find((item) => item.id === tabId);
      if (!tab || !autoSaveEnabled || tab.content === tab.savedContent || tab.isSaving || tab.connectionId !== currentConnectionId) {
        clearAutoSaveTimer(tabId);
      }
    }
  }, [tabs, autoSaveEnabled, currentConnectionId, pendingClose]);

  function clearAutoSaveTimer(tabId: string): void {
    const timer = autoSaveTimersRef.current[tabId];
    if (!timer) {
      return;
    }

    clearTimeout(timer);
    delete autoSaveTimersRef.current[tabId];
  }

  function clearAllAutoSaveTimers(): void {
    for (const tabId of Object.keys(autoSaveTimersRef.current)) {
      clearAutoSaveTimer(tabId);
    }
  }

  async function reloadImageTab(tabId: string): Promise<void> {
    const tab = tabs.find((item) => item.id === tabId);
    if (!tab || tab.kind !== 'image' || tab.connectionId !== currentConnectionId) {
      return;
    }

    setReloadingImagePath(tab.path);
    try {
      const file = await api.readBinaryFile({ path: tab.path });
      const nextDataUrl = buildImageDataUrl(file.path, file.base64);

      setTabs((previous) =>
        previous.map((item) =>
          item.id === tabId
            ? {
                ...item,
                imageDataUrl: nextDataUrl,
                byteLength: file.byteLength,
                modifiedAt: file.modifiedAt,
              }
            : item,
        ),
      );
    } catch (error) {
      setStatusMessage(getErrorMessage(error, `Unable to reload ${tab.path}`));
    } finally {
      setReloadingImagePath(null);
    }
  }


  async function openFile(remotePath: string, target?: { line: number; column: number }): Promise<void> {
    if (!currentConnectionId || currentConnectionId !== owner.current) return;
    const id = buildTabId(currentConnectionId, remotePath);
    setSelectedTreePath(remotePath);
    if (!tabs.some(tab => tab.id === id)) {
      setIsLoadingFile(true);
      setStatusMessage(`Opening ${remotePath}`);
      try {
        const read = isImagePath(remotePath) ? buildImageTab : buildTextTab;
        const job = opening.current.get(id) ?? read(currentConnectionId, remotePath);
        opening.current.set(id, job);
        const nextTab = await job;
        if (currentConnectionId !== owner.current) return;
        setTabs(previous => previous.some(tab => tab.id === id) ? previous : [...previous, nextTab]);
        setStatusMessage(`Opened ${remotePath}`);
      } catch (error) {
        if (currentConnectionId === owner.current) setStatusMessage(getErrorMessage(error, `Unable to open ${remotePath}`));
        return;
      } finally {
        opening.current.delete(id);
        setIsLoadingFile(opening.current.size > 0);
      }
    }
    setActiveTabId(id);
    setEditorRevealTarget(target ? { tabId: id, ...target } : null);
  }

  async function refreshTail(tab: EditorTabItem) {
    if (tab.connectionId !== owner.current || tab.kind !== 'tail') return;
    try {
      const next = await buildTextTab(tab.connectionId, tab.path);
      setTabs(previous => previous.map(item => item === tab ? next : item));
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to refresh log preview'));
    }
  }

  function updateTab(id: string, patch: Partial<EditorTabItem>) {
    setTabs(previous => previous.map(tab => tab.id === id ? { ...tab, ...patch } : tab));
  }

  function updateActiveTabContent(content: string | undefined) {
    if (content === undefined || !activeTab || activeTab.content === content) return;
    clearAutoSaveTimer(activeTab.id);
    updateTab(activeTab.id, { content, saveError: undefined, autosaveRevision: activeTab.autosaveRevision + 1 });
  }

  const autoSave = useStableCallback((id: string, revision: number) => {
    const tab = tabs.find(item => item.id === id);
    if (autoSaveEnabled && !pendingClose && tab?.autosaveRevision === revision && !tab.conflict && !tab.saveError) {
      void saveTab(id);
    }
  });

  function saveTab(id: string, overwrite = false): Promise<boolean> {
    clearAutoSaveTimer(id);
    const inFlight = saving.current.get(id);
    if (inFlight) return inFlight;
    const tab = latest.current.find(item => item.id === id);
    if (!tab || tab.connectionId !== owner.current) return Promise.resolve(false);
    if (!dirty(tab)) return Promise.resolve(true);
    if (tab.conflict && !overwrite) {
      setConflictId(id);
      return Promise.resolve(false);
    }

    const job = write(tab, overwrite).finally(() => saving.current.delete(id));
    saving.current.set(id, job);
    return job;
  }

  async function write(tab: EditorTabItem, overwrite: boolean): Promise<boolean> {
    const { id, content, path } = tab;
    updateTab(id, { isSaving: true, saveError: undefined });
    try {
      // Overwrite only the version shown in the comparison, never a later edit.
      const result = await api.writeFileAtomic({
        path, content, expectedRevision: overwrite ? tab.conflict?.revision : tab.revision,
      }, tab.connectionId);
      if (tab.connectionId !== owner.current) return false;
      if (result.conflict) {
        updateTab(id, { isSaving: false, conflict: result.conflict });
        setConflictId(id);
        setStatusMessage(`Remote changes in ${path}. Auto save paused.`);
        return false;
      }
      updateTab(id, { isSaving: false, savedContent: content, revision: result.revision, conflict: undefined });
      setStatusMessage(`Saved ${path}`);
      return latest.current.find(item => item.id === id)?.content === content;
    } catch (error) {
      const message = getErrorMessage(error, `Unable to save ${path}`);
      updateTab(id, { isSaving: false, saveError: message });
      if (tab.connectionId === owner.current) setStatusMessage(message);
      return false;
    }
  }

  function resolveConflict(choice: 'local' | 'remote' | 'cancel') {
    setConflictId(null);
    if (!conflict?.conflict) return;
    if (choice === 'local') void saveTab(conflict.id, true);
    if (choice === 'remote') {
      const { content, revision } = conflict.conflict;
      updateTab(conflict.id, { content, savedContent: content, revision, conflict: undefined, saveError: undefined });
    }
  }

  function affected(action: CloseAction) {
    return latest.current.filter(tab => (action.kind !== 'tab' || tab.id === action.id) && (dirty(tab) || tab.isSaving));
  }

  function requestClose(action: CloseAction) {
    if (affected(action).length) setPendingClose(action);
    else void finishClose(action);
  }

  async function finishClose(action: CloseAction) {
    if (action.kind === 'window') {
      await api.confirmWindowClose?.();
    } else if (action.kind === 'disconnect') {
      clearAllAutoSaveTimers();
      await disconnect();
    } else {
      clearAutoSaveTimer(action.id);
      const index = tabs.findIndex(tab => tab.id === action.id);
      setTabs(previous => previous.filter(tab => tab.id !== action.id));
      setActiveTabId(previous => previous === action.id ? (tabs[index + 1] ?? tabs[index - 1])?.id ?? null : previous);
    }
  }

  async function confirmClose(choice: 'save' | 'discard' | 'cancel') {
    if (closing || !pendingClose) return;
    const action = pendingClose;
    if (choice === 'cancel') {
      setPendingClose(null);
      return;
    }
    setClosing(true);
    try {
      const targets = affected(action);
      if (choice === 'save') {
        for (const tab of targets) {
          if (!await saveTab(tab.id)) return;
        }
        // Do not discard edits made while a different file was being saved.
        if (targets.some(tab => latest.current.find(item => item.id === tab.id)?.content !== tab.content)) return;
      } else {
        await Promise.all(targets.map(tab => saving.current.get(tab.id)));
      }
      await finishClose(action);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to close'));
    } finally {
      setClosing(false);
      setPendingClose(null);
    }
  }

  function resetTabs() {
    clearAllAutoSaveTimers();
    setTabs([]);
    setActiveTabId(null);
    setConflictId(null);
    setEditorRevealTarget(null);
  }

  function remapSession(previous: string | null, next: string) {
    if (!previous) return;
    setTabs(items => remapTabsToConnection(items, previous, next));
    if (activeTab?.connectionId === previous) setActiveTabId(buildTabId(next, activeTab.path));
  }

  function renameTabs(from: string, to: string) {
    setTabs((previous) =>
      previous.map((tab) => {
        if (tab.connectionId !== currentConnectionId) {
          return tab;
        }

        const nextPath = remapPathAfterRename(from, to, tab.path);
        if (!nextPath) {
          return tab;
        }

        return {
          ...tab,
          isSaving: false,
          id: buildTabId(tab.connectionId, nextPath),
          path: nextPath,
          name: nextPath.split('/').pop() || nextPath,
        };
      }),
    );

    if (currentConnectionId && activeTab?.connectionId === currentConnectionId) {
      const nextActivePath = remapPathAfterRename(from, to, activeTab.path);
      if (nextActivePath) {
        setActiveTabId(buildTabId(currentConnectionId, nextActivePath));
      }
    }
  }

  function removeDeletedTabs(path: string) {
    const removed = (tab: EditorTabItem) =>
      tab.connectionId === currentConnectionId && (tab.path === path || tab.path.startsWith(`${path}/`));
    // Edits can arrive after the confirmation while a recursive delete is running.
    setTabs(previous => previous.filter(tab => !removed(tab) || dirty(tab) || tab.isSaving).map(tab =>
      removed(tab) ? { ...tab, saveError: 'Remote file deleted. Your local edits are still open.' } : tab,
    ));
    const active = latest.current.find(tab => tab.id === activeTabId);
    if (active && removed(active) && !dirty(active) && !active.isSaving) setActiveTabId(null);
  }

  return {
    tabs, activeTabId, activeTab, setActiveTabId, isLoadingFile, autoSaveEnabled, setAutoSaveEnabled,
    editorRevealTarget, setEditorRevealTarget, imageAutoRefresh, setImageAutoRefresh, reloadingImagePath,
    refreshTail, reloadImageTab, openFile, saveTab, saveActiveTab, updateActiveTabContent, resetTabs, remapSession,
    renameTabs, removeDeletedTabs, requestClose, conflict, resolveConflict, confirmClose, closing,
    pendingClose, unsaved: pendingClose ? affected(pendingClose) : [],
    canSave: !!currentConnectionId && (!pendingClose || affected(pendingClose).every(tab => tab.connectionId === currentConnectionId)),
  };
}
