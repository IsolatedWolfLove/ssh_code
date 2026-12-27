import { FolderOpen, Search, SquareTerminal, Upload } from 'lucide-react';
import { getWorkspaceName } from '../lib/workspace';

export function WorkspaceHome({ path, ready, connected, onFolder, onSearch, onUpload, onTerminal }: {
  path: string;
  ready: boolean;
  connected: boolean;
  onFolder: () => void;
  onSearch: () => void;
  onUpload: () => void;
  onTerminal: () => void;
}) {
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
  const actions = [
    { label: 'Open folder', Icon: FolderOpen, run: onFolder, shortcut: mod + ' ⇧ O' },
    { label: 'Search in files', Icon: Search, run: onSearch, shortcut: mod + ' ⇧ F' },
    { label: 'Upload files', Icon: Upload, run: onUpload, shortcut: mod + ' ⇧ U' },
    { label: 'New terminal', Icon: SquareTerminal, run: onTerminal, shortcut: mod + ' ⇧ `', shell: true },
  ];
  return (
    <div className="workspace-home">
      <div className="home-actions">
        <div className="home-heading">
          <span><FolderOpen size={24} /></span>
          <div>
            <h2 title={path}>{path === '/' ? 'Root directory' : getWorkspaceName(path)}</h2>
            <p title={path}>{path}</p>
          </div>
        </div>
        {actions.map(({ label, run, Icon, shortcut, shell }) => (
          <button key={label} className="home-command" onClick={run} disabled={shell ? !connected : !ready}>
            <Icon size={17} /><span>{label}</span><kbd>{shortcut}</kbd>
          </button>
        ))}
      </div>
    </div>
  );
}
