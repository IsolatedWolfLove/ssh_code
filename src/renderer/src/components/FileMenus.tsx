import { ChevronDown, Download, FilePlus, FolderPlus, PencilLine, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export interface TreeMenu {
  path: string;
  kind: 'directory' | 'file';
  x: number;
  y: number;
}
const items = [
  { id: 'upload', label: 'Upload Here', icon: Upload, directoryOnly: true },
  { id: 'download', label: 'Download', icon: Download },
  { id: 'create-file', label: 'New File', icon: FilePlus, directoryOnly: true },
  { id: 'create-folder', label: 'New Folder', icon: FolderPlus, directoryOnly: true },
  { id: 'idle-download', label: 'Idle Download…', icon: Download },
  { id: 'rename', label: 'Rename', icon: PencilLine },
  { id: 'delete', label: 'Delete', icon: Trash2 },
] as const;

export type FileAction = typeof items[number]['id'];

function useClickOutside(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function outside(event: MouseEvent) {
      if (!ref.current?.contains(event.target as Node)) close();
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [close]);
  return ref;
}

export function FileContextMenu({ menu, onClose, onAction }: {
  menu: TreeMenu;
  onClose: () => void;
  onAction: (action: FileAction, path: string) => void;
}) {
  const ref = useClickOutside(onClose);
  return (
    <div ref={ref} className="tree-context-menu" style={{ left: menu.x, top: menu.y }}>
      {items.map(item => {
        if ('directoryOnly' in item && menu.kind !== 'directory') return null;
        return (
          <button
            key={item.id}
            className={item.id === 'delete' ? 'tree-context-menu-item tree-context-menu-item-danger' : 'tree-context-menu-item'}
            onClick={() => onAction(item.id, menu.path)}
          >
            <item.icon size={14} />
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function FileMenu({ ready, selectedPath, directory, canDisconnect, onAction, onOpenFolder, onNewWindow, onDisconnect }: {
  ready: boolean;
  selectedPath?: string;
  directory: string;
  canDisconnect: boolean;
  onAction: (action: FileAction, path: string) => void;
  onOpenFolder: () => void;
  onNewWindow: () => void;
  onDisconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(() => setOpen(false));
  const entries: [string, boolean, () => void][] = [
    ['Open Folder', ready, onOpenFolder],
    ['New File', ready, () => onAction('create-file', directory)],
    ['New Folder', ready, () => onAction('create-folder', directory)],
    ['Upload Here…', ready, () => onAction('upload', directory)],
    ['Download Selected…', ready && !!selectedPath, () => onAction('download', selectedPath!)],
    ['Rename', ready && !!selectedPath, () => onAction('rename', selectedPath!)],
    ['Delete Selected', ready && !!selectedPath, () => onAction('delete', selectedPath!)],
  ];
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={open ? 'menu-button menu-button-open' : 'menu-button'} onClick={() => setOpen(!open)}>
        <span>File</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="menu-dropdown" onClick={() => setOpen(false)}>
          {entries.map(([label, enabled, run]) =>
            <button key={label} className="menu-item" disabled={!enabled} onClick={run}>{label}</button>
          )}
          <div className="menu-divider" />
          <button className="menu-item" onClick={onNewWindow}>New Connection</button>
          <button className="menu-item" disabled={!canDisconnect} onClick={onDisconnect}>Disconnect</button>
        </div>
      )}
    </div>
  );
}
