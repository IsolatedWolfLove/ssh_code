import { useEffect, useState, type RefObject } from 'react';
import api from '../lib/api';
import { getErrorMessage } from '../lib/workspace';

export function useVisionMode(
  currentConnectionId: string | null,
  session: RefObject<string | null>,
  setStatusMessage: (message: string) => void,
) {
  const [visionModeActive, setVisionModeActive] = useState(false);
  const [visionModeBusy, setVisionModeBusy] = useState(false);
  const [visionStreamId, setVisionStreamId] = useState<string | null>(null);

  useEffect(() => {
    setVisionModeActive(false);
    setVisionStreamId(null);
    setVisionModeBusy(false);
  }, [currentConnectionId]);

  async function startVisionMode(): Promise<void> {
    if (!currentConnectionId) {
      setStatusMessage('Connect before starting vision mode');
      return;
    }

    setVisionModeBusy(true);
    try {
      const { display } = await api.enableVisionMode();
      if (session.current !== currentConnectionId) return;
      const { streamId } = await api.startVideoStream({
        display,
        width: 1280,
        height: 720,
        fps: 15,
        quality: 5,
      });
      if (session.current !== currentConnectionId) return;
      setVisionModeActive(true);
      setVisionStreamId(streamId);
      setStatusMessage(`Vision mode enabled on ${display}. DISPLAY exported to all open terminals.`);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to start vision mode'));
    } finally {
      setVisionModeBusy(false);
    }
  }

  async function stopVisionMode(): Promise<void> {
    setVisionModeBusy(true);
    try {
      if (visionStreamId) {
        await api.stopVideoStream(visionStreamId);
      }
      if (session.current !== currentConnectionId) return;
      await api.disableVisionMode();
      setVisionModeActive(false);
      setVisionStreamId(null);
      setStatusMessage('Vision mode stopped');
    } catch (error) {
      setStatusMessage(getErrorMessage(error, 'Unable to stop vision mode'));
    } finally {
      setVisionModeBusy(false);
    }
  }

  async function toggleVisionMode(): Promise<void> {
    if (visionModeActive) {
      await stopVisionMode();
    } else {
      await startVisionMode();
    }
  }

  return { visionModeActive, visionStreamId, visionModeBusy, stopVisionMode, toggleVisionMode };
}
