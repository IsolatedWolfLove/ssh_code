import { useEffect, useState } from 'react';
import type { HostMetricsEvent, HostMetricsSnapshot } from '../../../shared/contracts';
import api from '../lib/api';

const HOST_METRICS_INTERVAL_MS = 4000;

export function useHostMetrics(currentConnectionId: string | null, workspacePath: string) {
  const [hostMetrics, setHostMetrics] = useState<HostMetricsSnapshot | null>(null);
  const [hostMetricsError, setHostMetricsError] = useState<string | null>(null);
  useEffect(() => {
    const unsubscribe = api.onHostMetrics((event: HostMetricsEvent) => {
      // Snapshots from a previous connection would otherwise linger after a
      // reconnect and describe the wrong host.
      if (event.connectionId !== currentConnectionId) {
        return;
      }

      if (event.snapshot) {
        setHostMetrics(event.snapshot);
        setHostMetricsError(null);
        return;
      }

      setHostMetricsError(event.error ?? 'Unable to collect host metrics');
    });

    return unsubscribe;
  }, [currentConnectionId]);

  useEffect(() => {
    if (!currentConnectionId) {
      setHostMetrics(null);
      setHostMetricsError(null);
      return;
    }

    void api.startHostMetrics(workspacePath, HOST_METRICS_INTERVAL_MS).catch(() => {
      // A failed start just leaves the strip in its unavailable state.
    });

    return () => {
      void api.stopHostMetrics().catch(() => undefined);
    };
  }, [currentConnectionId, workspacePath]);

  return { hostMetrics, hostMetricsError };
}
