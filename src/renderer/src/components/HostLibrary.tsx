import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, ChevronRight, Folder, Import, LoaderCircle, Network, PencilLine,
  RefreshCw, Search, Server, ServerOff, SquareTerminal, Trash2, X,
} from 'lucide-react';
import type { SavedConnectionSummary } from '../../../shared/contracts';
import type { useConnections } from '../hooks/useConnections';

type Connections = ReturnType<typeof useConnections>;

const authLabels = {
  password: 'Password', privateKey: 'SSH key', auto: 'Auto', agent: 'Agent', tailscale: 'Tailscale',
};

function HostRow({ host, connections }: { host: SavedConnectionSummary; connections: Connections }) {
  const [expanded, setExpanded] = useState(false);
  const connecting = connections.activeSavedConnectionId === host.id;
  const busy = !!connections.busyAction || connections.removingSavedConnectionId === host.id;
  const auth = connections.connectionForm.authMethod === 'tailscale' ? 'Tailscale' : authLabels[host.authMethod ?? 'password'];
  const address = `${host.username}@${host.host}:${host.port}`;
  const lastUsed = new Date(host.lastConnectedAt);
  const date = Number.isNaN(lastUsed.getTime()) ? '' : lastUsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const connect = (path?: string) => void connections.connectSaved(host, path, true);
  return (
    <div className="host-row">
      <div className="host-main">
        <button type="button" className="saved-connection-button" disabled={busy}
          title={`Connect to ${address} with ${auth}`} onClick={() => connect()}>
          <span className="host-symbol">{connecting ? <LoaderCircle size={17} className="spin" /> : <Server size={17} />}</span>
          <span className="host-copy">
            <strong>{host.displayName}</strong>
            <span>{address}</span>
          </span>
          <ArrowRight className="host-go" size={16} />
        </button>
        <button className="icon-button host-expand" type="button" title={`Workspaces and settings for ${host.displayName}`}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <ChevronRight size={16} />
        </button>
      </div>
      {expanded && (
        <div className="host-details">
          <div className="host-meta">
            <span>{auth}{date && ` · ${date}`}</span>
            <button className="icon-button" title={`Rename ${host.displayName}`} disabled={busy}
              onClick={() => connections.openRenameSavedConnectionDialog(host.id)}><PencilLine size={15} /></button>
            <button className="icon-button danger" title={`Remove ${host.displayName}`} disabled={busy} onClick={() => {
              if (window.confirm(`Remove “${host.displayName}” from saved connections?\n${address}`)) {
                void connections.removeSavedConnection(host.id);
              }
            }}><Trash2 size={15} /></button>
          </div>
          {host.workspacePaths.map(path => (
            <button type="button" key={path} className="workspace-link" title={`Connect and open ${path}`}
              onClick={() => connect(path)} disabled={busy}>
              <Folder size={15} /><span>{path}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function HostLibrary({ connections }: { connections: Connections }) {
  const { connectionForm, isLoadingTailscaleHosts, tailscaleHosts, busyAction, loadTailscaleHosts,
    savedConnections, isLoadingSavedConnections, isImportingSshConfig, importSshConfig } = connections;
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    function findHost(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setExpanded(true);
        requestAnimationFrame(() => search.current?.select());
      }
      if (event.key === 'Escape' && !query) setExpanded(false);
    }
    window.addEventListener('keydown', findHost);
    return () => window.removeEventListener('keydown', findHost);
  }, [query]);

  useEffect(() => {
    if (busyAction) setExpanded(false);
  }, [busyAction]);
  const filter = query.trim().toLowerCase();
  const matches = (...fields: (string | undefined)[]) => fields.some(s => s?.toLowerCase().includes(filter));
  const hosts = savedConnections.filter(h => matches(h.displayName, h.host, h.username, `${h.username}@${h.host}:${h.port}`, ...h.workspacePaths));
  const tailscale = connectionForm.authMethod === 'tailscale';
  const devices = tailscaleHosts.filter(h => matches(h.host, h.displayName, h.ip, h.dnsName));
  return (
    <aside className="host-library" data-expanded={expanded}>
      <div className="brand">
        <span className="brand-icon"><SquareTerminal size={22} /></span> SSH Studio
        <button className="quiet-button compact-hosts" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          {expanded ? <X size={16} /> : <Server size={16} />}
          {expanded ? 'Close' : tailscale ? 'Devices' : 'Hosts'}
        </button>
      </div>
      <div className="host-search input-shell">
        <Search size={16} />
        <input ref={search} type="text" placeholder="Find a host…" title="Find a host (Ctrl/Cmd+F)" aria-label="Find a host" value={query}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => {
            if (e.key === 'Escape') setQuery('');
            if (e.key === 'Enter' && filter) {
              e.currentTarget.closest('aside')?.querySelector<HTMLButtonElement>('.saved-connection-button:not(:disabled)')?.click();
            }
          }} />
        {query && <button className="icon-button" title="Clear search" onClick={() => {
          setQuery(''); search.current?.focus();
        }}><X size={15} /></button>}
      </div>
      <div className="host-scroll">
        {tailscale && <>
          <div className="host-heading">
            Tailscale devices
            <button className="icon-button" title="Refresh Tailscale hosts" disabled={!!busyAction || isLoadingTailscaleHosts}
              onClick={() => void loadTailscaleHosts()}><RefreshCw size={15} className={isLoadingTailscaleHosts ? 'spin' : ''} /></button>
          </div>
          {devices.map(device => {
            const username = connectionForm.username.trim() || device.sshUser?.trim();
            return (
              <div className="host-main" key={device.id}>
                <button className="saved-connection-button" type="button"
                  disabled={!!busyAction || !device.online || !device.host.trim() || !username}
                  title={username ? `Connect as ${username} via Tailscale` : 'Enter an SSH username first'}
                  onClick={() => void connections.connect(connections.applyTailscaleHost(device))}>
                  <span className="host-symbol"><Network size={17} /></span>
                  <span className="host-copy">
                    <strong>{device.displayName}</strong>
                    <span>{device.host} · {device.online ? 'Online' : 'Offline'} {device.os}</span>
                  </span>
                </button>
              </div>
            );
          })}
          {!devices.length && <p className="hosts-note">{isLoadingTailscaleHosts ? 'Finding devices…' :
            filter ? 'No matching devices' : 'No devices found. Check that Tailscale is running and signed in.'}</p>}
        </>}
        <div className="host-heading">Saved hosts <span>{hosts.length}</span></div>
        {hosts.map(host => <HostRow host={host} key={host.id} connections={connections} />)}
        {!hosts.length && (isLoadingSavedConnections ? <p className="hosts-note">Loading hosts…</p> :
          filter ? <p className="hosts-note">No matching hosts</p> :
          <div className="empty-hosts">
            <ServerOff size={24} />
            <strong>No saved hosts yet</strong>
            <p>Connect to a server or import your SSH config to add hosts here.</p>
          </div>
        )}
      </div>
      <button type="button" className="secondary-button import-hosts" disabled={!!busyAction || isImportingSshConfig}
        onClick={() => void importSshConfig()}>
        {isImportingSshConfig ? <LoaderCircle size={16} className="spin" /> : <Import size={16} />}
        Import SSH config
      </button>
    </aside>
  );
}
