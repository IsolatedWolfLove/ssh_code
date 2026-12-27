import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, Ellipsis, FileCode2, FileImage, FileText, Folder, FolderOpen, LoaderCircle, Braces, Search, X } from 'lucide-react';

import type { RemoteDirectoryEntry } from '../../../shared/contracts';

import { getParentPath } from '../lib/workspace';
import type { FileAction } from './FileMenus';
import { ExplorerToolbar } from './ExplorerToolbar';

interface FileTreeProps {
  workspacePath: string;
  directory: string;
  onEnter: (path: string) => void;
  onFolder: () => void;
  onRefresh: (path: string) => void;
  entriesByDirectory: Record<string, RemoteDirectoryEntry[]>;
  expandedDirectories: Set<string>;
  loadingDirectories: Set<string>;
  activeFilePath: string | null;
  selectedPath: string | null;
  onSelectPath: (remotePath: string) => void;
  onToggleDirectory: (remotePath: string) => void;
  onOpenFile: (remotePath: string) => void;
  onAction: (action: FileAction, path: string) => void;
  onOpenContextMenu: (
    remotePath: string,
    kind: 'directory' | 'file',
    position: { x: number; y: number },
  ) => void;
}

interface VisibleTreeRow {
  depth: number;
  entry: RemoteDirectoryEntry;
}

const TREE_ROW_HEIGHT = 32;
const TREE_OVERSCAN = 8;

function buildVisibleRows(
  entriesByDirectory: Record<string, RemoteDirectoryEntry[]>,
  expandedDirectories: Set<string>,
  workspacePath: string,
): VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = [];

  function append(entries: RemoteDirectoryEntry[], depth: number): void {
    for (const entry of entries) {
      rows.push({ depth, entry });

      if (entry.kind === 'directory' && expandedDirectories.has(entry.path)) {
        append(entriesByDirectory[entry.path] ?? [], depth + 1);
      }
    }
  }

  append(entriesByDirectory[workspacePath] ?? [], 0);
  return rows;
}

export const FileTree = memo(function FileTree({
  workspacePath, directory, onEnter, onFolder, onRefresh,
  entriesByDirectory,
  expandedDirectories,
  loadingDirectories,
  activeFilePath,
  selectedPath,
  onSelectPath,
  onToggleDirectory,
  onOpenFile,
  onAction,
  onOpenContextMenu,
}: FileTreeProps) {
  const rootEntries = entriesByDirectory[workspacePath] ?? [];
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const filterInput = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const query = filter?.trim().toLowerCase();
  const expandedRows = useMemo(
    () => buildVisibleRows(entriesByDirectory, expandedDirectories, workspacePath),
    [entriesByDirectory, expandedDirectories, workspacePath],
  );
  const visibleRows = useMemo(() => query
    ? expandedRows.filter(row => row.entry.name.toLowerCase().includes(query))
    : expandedRows, [expandedRows, query]);
  const totalHeight = visibleRows.length * TREE_ROW_HEIGHT;
  const visibleCount = viewportHeight > 0 ? Math.ceil(viewportHeight / TREE_ROW_HEIGHT) : 24;
  const startIndex = Math.max(0, Math.min(visibleRows.length - visibleCount,
    Math.floor(scrollTop / TREE_ROW_HEIGHT)) - TREE_OVERSCAN);
  const endIndex = Math.min(
    visibleRows.length,
    startIndex + visibleCount + TREE_OVERSCAN * 2,
  );
  const windowedRows = visibleRows.slice(startIndex, endIndex);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const updateMeasurements = () => {
      setViewportHeight(element.clientHeight);
      setScrollTop(element.scrollTop);
    };

    updateMeasurements();

    const resizeObserver = new ResizeObserver(() => {
      updateMeasurements();
    });
    resizeObserver.observe(element);

    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'f' && !event.shiftKey) {
      event.preventDefault();
      if (filterInput.current) filterInput.current.select();
      else setFilter('');
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = visibleRows.findIndex(row => row.entry.path === selectedPath);
    const entry = visibleRows[index]?.entry;
    const tree = event.currentTarget;
    function move(to: number) {
      const next = visibleRows[to];
      if (!next) return;
      onSelectPath(next.entry.path);
      tree.focus({ preventScroll: true });
      const offset = to * TREE_ROW_HEIGHT;
      if (offset < tree.scrollTop) tree.scrollTop = offset;
      if (offset + TREE_ROW_HEIGHT > tree.scrollTop + tree.clientHeight) {
        tree.scrollTop = offset + TREE_ROW_HEIGHT - tree.clientHeight;
      }
    }
    switch (event.key) {
      case 'Escape': setFilter(null); break;
      case 'ArrowDown': move(index + 1); break;
      case 'ArrowUp': move(Math.max(0, index - 1)); break;
      case 'Home': move(0); break;
      case 'End': move(visibleRows.length - 1); break;
      case 'ArrowLeft':
        if (entry?.kind === 'directory' && expandedDirectories.has(entry.path)) onToggleDirectory(entry.path);
        else if (entry) move(visibleRows.findIndex(row => row.entry.path === getParentPath(entry.path)));
        break;
      case 'ArrowRight':
        if (entry?.kind === 'directory') {
          if (!expandedDirectories.has(entry.path)) onToggleDirectory(entry.path);
          else if (visibleRows[index + 1]?.depth > visibleRows[index].depth) move(index + 1);
        }
        break;
      case 'Enter':
        if (!entry) move(0);
        else if (entry.kind === 'directory') onToggleDirectory(entry.path);
        else onOpenFile(entry.path);
        break;
      case 'F2': if (entry) onAction('rename', entry.path); break;
      case 'Delete': if (entry && !event.repeat) onAction('delete', entry.path); break;
      case 'F10':
        if (!event.shiftKey) return;
        if (entry) {
          const rect = tree.querySelector('.tree-row-selected')?.getBoundingClientRect() ?? tree.getBoundingClientRect();
          onOpenContextMenu(entry.path, entry.kind, { x: rect.left + 30, y: rect.top + 24 });
        }
        break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <section className="file-tree">
      <ExplorerToolbar
        workspace={workspacePath}
        directory={directory}
        selected={selectedPath ?? workspacePath}
        loading={loadingDirectories.has(directory)}
        onSelect={onSelectPath}
        onFolder={onFolder}
        onEnter={onEnter}
        onRefresh={onRefresh}
        onAction={onAction}
        onMenu={position => {
          onSelectPath(workspacePath);
          onOpenContextMenu(workspacePath, 'directory', position);
        }}
        filtering={filter !== null}
        onFilter={() => setFilter(filter === null ? '' : null)}
      />
      {filter !== null && (
        <div className="input-shell explorer-filter">
          <Search size={14} />
          <input autoFocus ref={filterInput} aria-label="Filter visible files" placeholder="Filter visible files" value={filter}
            onChange={e => {
              setFilter(e.target.value);
              if (scrollRef.current) scrollRef.current.scrollTop = 0;
              onSelectPath(workspacePath);
            }}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                setFilter(null);
                scrollRef.current?.focus();
              }
              const first = visibleRows[0]?.entry;
              if (!first || e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault();
                scrollRef.current?.focus();
                onSelectPath(first.path);
                if (e.key === 'Enter') {
                  if (first.kind === 'directory') {
                    setFilter(null);
                    onToggleDirectory(first.path);
                  } else onOpenFile(first.path);
                }
              }
            }} />
          <button className="icon-button" title="Close filter" onClick={() => setFilter(null)}><X size={14} /></button>
        </div>
      )}
      <div
        className="tree-scroll"
        role="tree"
        aria-label="Remote files"
        tabIndex={0}
        aria-activedescendant={windowedRows.some(row => row.entry.path === selectedPath) ? 'selected-entry' : undefined}
        onKeyDown={navigate}
        ref={scrollRef}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
      >
        {loadingDirectories.has(workspacePath) && rootEntries.length === 0 ? (
          <div className="tree-loading">
            <LoaderCircle className="spin" size={15} />
            <span>Loading {workspacePath}</span>
          </div>
        ) : query && !visibleRows.length ? (
          <div className="tree-loading">No matching files</div>
        ) : !rootEntries.length ? (
          <div className="tree-loading">{entriesByDirectory[workspacePath] ? 'This folder is empty' : 'No files loaded'}</div>
        ) : (
          <div className="tree-virtual-space" style={{ height: totalHeight }}>
            <div
              className="tree-virtual-window"
              style={{ transform: `translateY(${startIndex * TREE_ROW_HEIGHT}px)` }}
            >
              {windowedRows.map(({ depth, entry }) => (
                <TreeRow
                  key={entry.path}
                  entry={entry}
                  depth={query ? 0 : depth}
                  label={query && depth > 0 ? entry.path.slice(workspacePath === '/' ? 1 : workspacePath.length + 1) : entry.name}
                  expanded={entry.kind === 'directory' && expandedDirectories.has(entry.path)}
                  loading={entry.kind === 'directory' && loadingDirectories.has(entry.path)}
                  active={activeFilePath === entry.path}
                  selected={selectedPath === entry.path}
                  onSelectPath={onSelectPath}
                  onToggleDirectory={onToggleDirectory}
                  onOpenFile={onOpenFile}
                  onOpenContextMenu={onOpenContextMenu}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
});

interface TreeRowProps {
  label: string;
  entry: RemoteDirectoryEntry;
  depth: number;
  expanded: boolean;
  loading: boolean;
  active: boolean;
  selected: boolean;
  onSelectPath: (remotePath: string) => void;
  onToggleDirectory: (remotePath: string) => void;
  onOpenFile: (remotePath: string) => void;
  onOpenContextMenu: FileTreeProps['onOpenContextMenu'];
}

const TreeRow = memo(function TreeRow({
  entry, label,
  depth,
  expanded,
  loading,
  active,
  selected,
  onSelectPath,
  onToggleDirectory,
  onOpenFile,
  onOpenContextMenu,
}: TreeRowProps) {
  const paddingLeft = 7 + depth * 15;
  const FileIcon = /\.(png|jpe?g|gif|webp|bmp)$/i.test(entry.name) ? FileImage :
    /\.(txt|md|log|out|err)$/i.test(entry.name) ? FileText :
    /\.(json|ya?ml|toml)$/i.test(entry.name) ? Braces : FileCode2;

  return (
    <div className="tree-node" style={{ height: TREE_ROW_HEIGHT }} role="treeitem"
      id={selected ? 'selected-entry' : undefined} aria-selected={selected} aria-level={depth + 1}
      aria-expanded={entry.kind === 'directory' ? expanded : undefined}>
      <button
        type="button"
        className={`tree-row ${active ? 'tree-row-active' : ''} ${selected ? 'tree-row-selected' : ''}`}
        tabIndex={-1}
        style={{ paddingLeft }}
        onClick={() => {
          onSelectPath(entry.path);
          if (entry.kind === 'directory') {
            onToggleDirectory(entry.path);
            return;
          }

          onOpenFile(entry.path);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          onSelectPath(entry.path);
          onOpenContextMenu(entry.path, entry.kind, { x: event.clientX, y: event.clientY });
        }}
        title={entry.path}
      >
        {entry.kind === 'directory' ? (
          <>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {expanded ? <FolderOpen size={15} /> : <Folder size={15} />}
          </>
        ) : (
          <>
            <span className="tree-spacer" />
            <FileIcon size={16} />
          </>
        )}
        <span className="tree-label"><bdi dir="ltr">{label}</bdi></span>
        {loading ? <LoaderCircle className="spin tree-spinner" size={13} /> : null}
      </button>
      <button type="button" className="icon-button entry-menu" tabIndex={-1} title={'Actions for ' + entry.name}
        onClick={e => {
          onSelectPath(entry.path);
          const rect = e.currentTarget.getBoundingClientRect();
          onOpenContextMenu(entry.path, entry.kind, { x: rect.right, y: rect.top });
        }}>
        <Ellipsis size={16} />
      </button>
    </div>
  );
});
