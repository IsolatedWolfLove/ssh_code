import { ArrowUp, Download, FilePlus2, FolderOpen, ListFilter, FolderPlus, RefreshCw, Upload } from 'lucide-react';
import { getParentPath } from '../lib/workspace';
import type { FileAction } from './FileMenus';

export function ExplorerToolbar({ workspace, directory, selected, loading, onFolder, onEnter, onSelect, onAction, onRefresh, onMenu, filtering, onFilter }: {
  workspace: string;
  directory: string;
  selected: string;
  loading: boolean;
  filtering: boolean;
  onFilter: () => void;
  onFolder: () => void;
  onEnter: (path: string) => void;
  onSelect: (path: string) => void;
  onAction: (action: FileAction, path: string) => void;
  onRefresh: (path: string) => void;
  onMenu: (pos: { x: number; y: number }) => void;
}) {
  return (
    <div className="explorer-toolbar">
      <div className="explorer-heading">
        <strong>Explorer</strong>
        <button className="icon-button" title="Filter visible files by name" aria-pressed={filtering} onClick={onFilter}>
          <ListFilter size={16} />
        </button>
        <button className="icon-button" title="Open folder (Ctrl/Cmd+Shift+O)" onClick={onFolder}><FolderOpen size={17} /></button>
        <button className="icon-button" title={`Refresh ${directory}`} disabled={loading} onClick={() => onRefresh(directory)}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
        </button>
      </div>
      <div className="explorer-path">
        <button className="icon-button" title="Open parent folder" disabled={workspace === '/'}
          onClick={() => onEnter(getParentPath(workspace))}><ArrowUp size={16} /></button>
        <button className="explorer-root" title={`Select ${workspace}`} aria-pressed={workspace === selected}
          onClick={() => onSelect(workspace)} onContextMenu={e => {
            e.preventDefault();
            onMenu({ x: e.clientX, y: e.clientY });
          }}><bdi dir="ltr">{workspace}</bdi></button>
        <button className="icon-button" title="Workspace actions" onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          onMenu({ x: rect.right, y: rect.top });
        }}>…</button>
      </div>
      <div className="explorer-actions" role="group" aria-label="File actions">
        <button className="icon-button" title={`New file in ${directory}`} onClick={() => onAction('create-file', directory)}>
          <FilePlus2 size={16} />
        </button>
        <button className="icon-button" title={`New folder in ${directory}`} onClick={() => onAction('create-folder', directory)}>
          <FolderPlus size={16} />
        </button>
        <span className="tool-divider" />
        <button className="quiet-button" title={`Upload to ${directory}`} onClick={() => onAction('upload', directory)}>
          <Upload size={16} /><span>Upload</span>
        </button>
        <button className="icon-button" title={`Download ${selected}`} onClick={() => onAction('download', selected)}>
          <Download size={16} />
        </button>
      </div>
    </div>
  );
}
