import {
  AppWindow, Camera, PanelBottom, PanelLeft, PlugZap, Power, Search, SquareTerminal, Terminal,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { useWorkspaceLayout } from '../hooks/useWorkspaceLayout';

interface ToolbarProps {
  host: string;
  connected: boolean;
  ready: boolean;
  busy: boolean;
  layout: ReturnType<typeof useWorkspaceLayout>;
  canTunnel: boolean;
  activeTunnels: number;
  observing: boolean;
  visionBusy: boolean;
  onSearch: () => void;
  onCommands: () => void;
  onTunnels: () => void;
  onVision: () => void;
  onDisconnect: () => void;
  onNewWindow: () => void;
  children: ReactNode;
}

export function WorkspaceToolbar({
  host, connected, ready, busy, layout, canTunnel, activeTunnels, observing, visionBusy, onSearch, onCommands,
  onTunnels, onVision, onDisconnect, onNewWindow, children,
}: ToolbarProps) {
  return (
    <header className="workspace-toolbar">
      <div className="host-identity" title={`${connected ? 'Connected' : 'Disconnected'} · ${host}`}>
        <span className="brand-icon"><SquareTerminal size={19} /></span>
        <span className="host-indicator" data-connected={connected} />
        <strong>{host}</strong>
      </div>
      <div className="tool-group">
        {children}
        <button className="quiet-button" title="Search in files (Ctrl/Cmd+Shift+F)" disabled={!ready} onClick={onSearch}>
          <Search size={16} /><span>Search</span>
        </button>
        <button className="quiet-button" title="Quick commands (Ctrl/Cmd+Shift+P)" onClick={onCommands}>
          <Terminal size={16} /><span>Commands</span>
        </button>
        <button className="quiet-button" disabled={!canTunnel} title="SSH tunnels (Ctrl/Cmd+Shift+T)" onClick={onTunnels}>
          <PlugZap size={16} /><span>Tunnels{activeTunnels > 0 && ` (${activeTunnels})`}</span>
        </button>
        <button className={`quiet-button vision-mode-button${observing ? ' vision-mode-active' : ''}`}
          disabled={!connected || visionBusy} aria-pressed={observing}
          title={observing ? 'Stop Vision Mode' : 'Vision Mode starts a virtual display and sets DISPLAY in open terminals'}
          onClick={onVision}>
          <Camera size={16} /><span>{observing ? 'Stop vision' : 'Vision'}</span>
        </button>
      </div>
      <div className="layout-actions">
        <button className="icon-button" title="Toggle explorer (Ctrl/Cmd+B)" aria-pressed={!layout.files.hidden}
          onClick={layout.files.toggle}><PanelLeft size={17} /></button>
        <button className="icon-button" title="Toggle terminal (Ctrl/Cmd+backtick)" aria-pressed={!layout.shell.hidden}
          onClick={layout.shell.toggle}><PanelBottom size={17} /></button>
        <span className="tool-divider" />
        <button className="icon-button" title="New connection window" onClick={onNewWindow}><AppWindow size={17} /></button>
        <button className="icon-button danger" title="Disconnect" disabled={busy} onClick={onDisconnect}>
          <Power size={17} />
        </button>
      </div>
    </header>
  );
}
