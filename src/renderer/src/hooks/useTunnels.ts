import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type { SavedConnectionSummary, SavedTunnelConfig, TunnelEvent, TunnelRuntimeState, TunnelSnapshot } from '../../../shared/contracts';
import api from '../lib/api';
import { getErrorMessage } from '../lib/workspace';

function isTunnelRunning(state: TunnelRuntimeState): boolean {
  return state.status === 'running' || state.status === 'starting';
}

export function useTunnels(
  currentSavedConnectionId: string | null,
  isConnected: boolean,
  setSavedConnections: Dispatch<SetStateAction<SavedConnectionSummary[]>>,
  setStatusMessage: (value: string) => void,
) {
  const [tunnelsDialogOpen, setTunnelsDialogOpen] = useState(false);
  const [tunnelSnapshots, setTunnelSnapshots] = useState<TunnelSnapshot[]>([]);
  const [tunnelDialogLoading, setTunnelDialogLoading] = useState(false);
  const [tunnelSaveBusy, setTunnelSaveBusy] = useState(false);
  const [busyTunnelIds, setBusyTunnelIds] = useState<Set<string>>(new Set());
  const activeTunnelCount = useMemo(
    () => tunnelSnapshots.filter((snapshot) => isTunnelRunning(snapshot.state)).length,
    [tunnelSnapshots],
  );

  useEffect(() => {
    if (isConnected) return;
    setTunnelsDialogOpen(false);
    setTunnelSnapshots([]);
    setBusyTunnelIds(new Set());
    setTunnelDialogLoading(false);
    setTunnelSaveBusy(false);
  }, [isConnected]);

  useEffect(() => {
    const unsubscribe = api.onTunnelEvent((event: TunnelEvent) => {
      setTunnelSnapshots((previous) =>
        previous.map((snapshot) =>
          snapshot.config.id === event.state.id
            ? {
                ...snapshot,
                state: event.state,
              }
            : snapshot,
        ),
      );

      if (event.state.message) {
        setStatusMessage(event.state.message);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!tunnelsDialogOpen || !currentSavedConnectionId) {
      return;
    }

    void loadTunnelSnapshots(currentSavedConnectionId);
  }, [currentSavedConnectionId, tunnelsDialogOpen]);

  function syncSavedConnectionTunnels(savedConnectionId: string, tunnels: SavedTunnelConfig[]): void {
    setSavedConnections((previous) =>
      previous.map((entry) =>
        entry.id === savedConnectionId
          ? {
              ...entry,
              tunnels,
            }
          : entry,
      ),
    );
  }

  function setTunnelBusy(tunnelId: string, busy: boolean): void {
    setBusyTunnelIds((previous) => {
      const next = new Set(previous);
      if (busy) {
        next.add(tunnelId);
      } else {
        next.delete(tunnelId);
      }
      return next;
    });
  }

  async function loadTunnelSnapshots(savedConnectionId = currentSavedConnectionId): Promise<void> {
    if (!savedConnectionId) {
      setTunnelSnapshots([]);
      return;
    }

    setTunnelDialogLoading(true);

    try {
      const snapshots: TunnelSnapshot[] = await api.listTunnels(savedConnectionId);
      setTunnelSnapshots(snapshots);
      syncSavedConnectionTunnels(
        savedConnectionId,
        snapshots.map((snapshot) => snapshot.config),
      );
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to load tunnels'));
    } finally {
      setTunnelDialogLoading(false);
    }
  }

  function openTunnelsDialog(): void {
    if (!isConnected || !currentSavedConnectionId) {
      setStatusMessage('Connect before opening tunnels');
      return;
    }

    setTunnelsDialogOpen(true);
  }

  async function saveTunnel(config: SavedTunnelConfig): Promise<void> {
    if (!currentSavedConnectionId) {
      throw new Error('No saved connection available for tunnels');
    }

    setTunnelSaveBusy(true);

    try {
      await api.saveTunnel(currentSavedConnectionId, config);
      await loadTunnelSnapshots(currentSavedConnectionId);
      setStatusMessage(`Saved tunnel ${config.name}`);
    } finally {
      setTunnelSaveBusy(false);
    }
  }

  async function deleteTunnel(tunnelId: string): Promise<void> {
    if (!currentSavedConnectionId) {
      return;
    }

    const tunnel = tunnelSnapshots.find((snapshot) => snapshot.config.id === tunnelId)?.config;
    setTunnelBusy(tunnelId, true);

    try {
      await api.removeTunnel(currentSavedConnectionId, tunnelId);
      await loadTunnelSnapshots(currentSavedConnectionId);
      if (tunnel) {
        setStatusMessage(`Deleted tunnel ${tunnel.name}`);
      }
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to delete tunnel'));
    } finally {
      setTunnelBusy(tunnelId, false);
    }
  }

  async function startTunnel(tunnelId: string): Promise<void> {
    if (!currentSavedConnectionId) {
      return;
    }

    setTunnelBusy(tunnelId, true);
    try {
      await api.startTunnel(currentSavedConnectionId, tunnelId);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to start tunnel'));
    } finally {
      setTunnelBusy(tunnelId, false);
    }
  }

  async function stopTunnel(tunnelId: string): Promise<void> {
    setTunnelBusy(tunnelId, true);
    try {
      await api.stopTunnel(tunnelId);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to stop tunnel'));
    } finally {
      setTunnelBusy(tunnelId, false);
    }
  }

  return {
    activeTunnelCount, openTunnelsDialog, tunnelsDialogOpen, setTunnelsDialogOpen, tunnelSnapshots,
    tunnelDialogLoading, tunnelSaveBusy, busyTunnelIds, saveTunnel, deleteTunnel, startTunnel, stopTunnel,
  };
}
