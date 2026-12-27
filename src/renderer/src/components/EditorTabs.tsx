import type { RemoteFilePayload } from '../../../shared/contracts';
import { useEffect, useRef } from 'react';
import { FileCode2, Image, Save, X } from 'lucide-react';

export interface EditorTabItem {
  id: string;
  connectionId: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  revision?: string;
  conflict?: RemoteFilePayload;
  saveError?: string;
  isSaving: boolean;
  autosaveRevision: number;
  /** Image tabs render a preview instead of the Monaco editor and are read-only. */
  kind?: 'text' | 'image' | 'tail';
  imageDataUrl?: string;
  byteLength?: number;
  modifiedAt?: number;
}

interface EditorTabsProps {
  tabs: EditorTabItem[];
  activeTabId: string | null;
  currentConnectionId: string | null;
  autoSaveEnabled: boolean;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onSave: (tabId: string) => void;
}

export function EditorTabs({
  tabs,
  activeTabId,
  currentConnectionId,
  autoSaveEnabled,
  onSelect,
  onClose,
  onSave,
}: EditorTabsProps) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('.tab-item-active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeTabId]);

  return (
    <div className="tab-strip" ref={strip}>
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const readOnly = tab.kind === 'image' || tab.kind === 'tail';
        const dirty = !readOnly && tab.content !== tab.savedContent;
        const stale = currentConnectionId !== null && currentConnectionId !== tab.connectionId;

        return (
          <div key={tab.id} className={`tab-item ${active ? 'tab-item-active' : ''}`}>
            <button type="button" className="tab-main" aria-pressed={active} onClick={() => onSelect(tab.id)} title={tab.path}>
              {dirty ? <span className="tab-status-dirty" aria-label="Unsaved changes" /> :
                tab.kind === 'image' ? <Image size={15} /> : <FileCode2 size={15} />}
              <span className="tab-name">{tab.name}</span>
              {tab.conflict ? <span className="tab-stale">conflict</span> : null}
              {tab.saveError ? <span className="tab-stale" title={tab.saveError}>save failed</span> : null}
              {stale ? <span className="tab-stale">stale</span> : null}
              {tab.isSaving ? <span className="tab-saving">{autoSaveEnabled ? 'autosaving' : 'saving'}</span> : null}
            </button>

            {readOnly || !dirty ? null : (
              <button
                type="button"
                className="tab-icon-button"
                onClick={() => onSave(tab.id)}
                disabled={!dirty || tab.isSaving || stale}
                title="Save"
              >
                <Save size={15} />
              </button>
            )}

            <button type="button" className="tab-icon-button" onClick={() => onClose(tab.id)} title="Close">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
