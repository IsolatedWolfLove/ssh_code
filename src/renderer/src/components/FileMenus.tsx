import { useDismiss } from '../hooks/useDismiss';
import { ChevronDown, Copy, Download, FilePlus, FolderOpen, FolderPlus, PencilLine, Trash2, Upload } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';

export interface TreeMenu {
  path: string;
  kind: 'directory' | 'file';
  x: number;
  y: number;
}
const items = [
  { id: 'open-folder', label: 'Open as Workspace', icon: FolderOpen, directoryOnly: true },
  { id: 'copy-path', label: 'Copy Path', icon: Copy },
  { id: 'upload', label: 'Upload Here', icon: Upload, directoryOnly: true },
  { id: 'download', label: 'Download', icon: Download },
  { id: 'create-file', label: 'New File', icon: FilePlus, directoryOnly: true },
  { id: 'create-folder', label: 'New Folder', icon: FolderPlus, directoryOnly: true },
  { id: 'idle-download', label: 'Idle Download…', icon: Download },
  { id: 'rename', label: 'Rename', icon: PencilLine },
  { id: 'delete', label: 'Delete', icon: Trash2 },
] as const;

export type FileAction = typeof items[number]['id'];

export function FileContextMenu({ menu, onClose, onAction }: {
  menu: TreeMenu;
  onClose: () => void;
  onAction: (action: FileAction, path: string) => void;
}) {
  const ref = useDismiss(true, onClose);
  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    function position() {
      if (!popup) return;
      popup.style.left = Math.max(6, Math.min(menu.x, innerWidth - popup.offsetWidth - 6)) + 'px';
      popup.style.top = Math.max(6, Math.min(menu.y, innerHeight - popup.offsetHeight - 6)) + 'px';
    }
    position();
    const previous = document.activeElement;
    const focus = requestAnimationFrame(() => popup.querySelector('button')?.focus({ preventScroll: true }));
    window.addEventListener('resize', position);
    return () => {
      cancelAnimationFrame(focus);
      window.removeEventListener('resize', position);
      if (previous instanceof HTMLElement && popup.contains(document.activeElement)) {
        queueMicrotask(() => {
          if (document.activeElement === document.body) previous.focus({ preventScroll: true });
        });
      }
    };
  }, [menu, ref]);
  return (
    <div ref={ref} className="tree-context-menu">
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
  const ref = useDismiss(open, () => setOpen(false));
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
      <button aria-expanded={open} className={open ? 'menu-button menu-button-open' : 'menu-button'} onClick={() => setOpen(!open)}>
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
