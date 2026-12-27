import { FolderSearch, RefreshCw } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef } from 'react';
import type { useEditorTabs } from '../hooks/useEditorTabs';
import { detectLanguage } from '../lib/workspace';
import { EditorTabs } from './EditorTabs';
import { ImagePreview } from './ImagePreview';

const RemoteEditor = lazy(() => import('./RemoteEditor'));

function EditorLoading({ spinning }: { spinning: boolean }) {
  return (
    <div className="editor-loading">
      <RefreshCw className={spinning ? 'spin' : ''} size={16} />
      <span>Loading editor</span>
    </div>
  );
}

function LogTail({ content, onRefresh }: { content: string; onRefresh: () => void }) {
  const view = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (view.current) view.current.scrollTop = view.current.scrollHeight;
  }, [content]);
  return (
    <div className="log-tail">
      <div className="sidebar-toolbar">
        <span>Read-only preview · Last 128 KiB</span>
        <button className="icon-button" title="Refresh log" onClick={onRefresh}><RefreshCw size={14} /></button>
      </div>
      <pre ref={view}>{content}</pre>
    </div>
  );
}

export function EditorPanel({ editor, currentConnectionId }: {
  editor: ReturnType<typeof useEditorTabs>;
  currentConnectionId: string | null;
}) {
  const {
    tabs, activeTabId, activeTab, setActiveTabId, isLoadingFile, autoSaveEnabled, setAutoSaveEnabled,
    editorRevealTarget, setEditorRevealTarget, imageAutoRefresh, setImageAutoRefresh, reloadingImagePath,
    reloadImageTab, saveTab, updateActiveTabContent,
  } = editor;
  return (
    <section className="editor-panel">
      <EditorTabs
        tabs={tabs}
        activeTabId={activeTabId}
        currentConnectionId={currentConnectionId}
        autoSaveEnabled={autoSaveEnabled}
        onSelect={setActiveTabId}
        onClose={id => editor.requestClose({ kind: 'tab', id })}
        onSave={(tabId) => {
          void saveTab(tabId);
        }}
      />

      <div className="editor-surface">
        {activeTab?.kind === 'tail' ? (
          <LogTail content={activeTab.content} onRefresh={() => void editor.refreshTail(activeTab)} />
        ) : activeTab?.kind === 'image' && activeTab.imageDataUrl ? (
          <ImagePreview
            path={activeTab.path}
            dataUrl={activeTab.imageDataUrl}
            byteLength={activeTab.byteLength ?? 0}
            modifiedAt={activeTab.modifiedAt}
            isReloading={reloadingImagePath === activeTab.path}
            autoRefresh={imageAutoRefresh}
            onToggleAutoRefresh={setImageAutoRefresh}
            onReload={() => {
              void reloadImageTab(activeTab.id);
            }}
          />
        ) : activeTab ? (
          <Suspense fallback={<EditorLoading spinning={isLoadingFile} />}>
            <RemoteEditor
              isLoadingFile={isLoadingFile}
              language={detectLanguage(activeTab.path)}
              tab={activeTab}
              revealTarget={editorRevealTarget?.tabId === activeTab.id ? editorRevealTarget : null}
              onRevealed={() => setEditorRevealTarget(null)}
              onChange={updateActiveTabContent}
            />
          </Suspense>
        ) : (
          <div className="editor-empty">
            <FolderSearch size={28} />
            <h2>No file open</h2>
            <p>Choose a remote file from the left pane to start editing.</p>
          </div>
        )}
      </div>
    </section>
  );
}
