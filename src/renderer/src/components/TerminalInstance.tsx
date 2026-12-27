import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TerminalEvent } from '../../../shared/contracts';
import { getScaledFontSize, useWindowFontScale } from '../window-font-scale';
import { getErrorMessage } from '../lib/workspace';
import api from '../lib/api';

type TerminalSinkSource = 'live' | 'replay';
export type TerminalSink = (event: TerminalEvent, source: TerminalSinkSource) => void;

interface TerminalInstanceProps {
  active: boolean;
  onActivate: () => void;
  onStatusMessage: (message: string) => void;
  registerSink: (terminalId: string, sink: TerminalSink) => () => void;
  sessionId: string;
}

interface TerminalContextMenuState {
  canCopy: boolean;
  x: number;
  y: number;
}

function shouldUseTextInputEvent(event: KeyboardEvent): boolean {
  return (
    event.type === 'keydown' &&
    event.key.length === 1 &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.isComposing
  );
}

export function TerminalInstance({
  active,
  onActivate,
  onStatusMessage,
  registerSink,
  sessionId,
}: TerminalInstanceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const fontScale = useWindowFontScale();
  const readyRef = useRef(true);
  const terminalRef = useRef<Terminal | null>(null);
  const pendingWriteRef = useRef('');
  const pendingWriteFrameRef = useRef<number | null>(null);
  const [ready, setReady] = useState(true);
  const [contextMenu, setContextMenu] = useState<TerminalContextMenuState | null>(null);

  const copySelection = useCallback(async (): Promise<void> => {
    const selection = terminalRef.current?.getSelection() ?? '';
    if (selection === '') {
      return;
    }

    try {
      await api.writeClipboardText(selection);
    } catch (error) {
      onStatusMessage(getErrorMessage(error, 'Unable to copy terminal selection'));
    }
  }, [onStatusMessage]);

  const pasteClipboard = useCallback(async (): Promise<void> => {
    if (!readyRef.current) {
      return;
    }

    try {
      const text = await api.readClipboardText();
      if (text !== '') {
        terminalRef.current?.paste(text);
      }
    } catch (error) {
      onStatusMessage(getErrorMessage(error, 'Unable to paste into terminal'));
    }
  }, [onStatusMessage]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const closeContextMenu = () => setContextMenu(null);
    window.addEventListener('blur', closeContextMenu);
    document.addEventListener('mousedown', closeContextMenu);
    document.addEventListener('wheel', closeContextMenu, { capture: true });
    return () => {
      window.removeEventListener('blur', closeContextMenu);
      document.removeEventListener('mousedown', closeContextMenu);
      document.removeEventListener('wheel', closeContextMenu, { capture: true });
    };
  }, [contextMenu]);

  useEffect(() => {
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"IBM Plex Mono", "JetBrains Mono", monospace',
      fontSize: getScaledFontSize(14),
      theme: {
        background: '#0e1119',
        foreground: '#dbe7f2',
        cursor: '#9cb2ff',
        black: '#10151d',
        brightBlack: '#576273',
      },
      convertEol: true,
      scrollback: 6000,
    });

    terminal.attachCustomKeyEventHandler((event) => {
      const key = event.key.toLowerCase();
      const terminalClipboardShortcut = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
      const macClipboardShortcut = event.metaKey && !event.ctrlKey && !event.altKey;

      if (event.type === 'keydown' && (terminalClipboardShortcut || macClipboardShortcut)) {
        if (key === 'c') {
          void copySelection();
          return false;
        }
        if (key === 'v') {
          void pasteClipboard();
          return false;
        }
      }

      // Avoid sending printable keys from both keydown and text-input events in Electron.
      if (shouldUseTextInputEvent(event)) {
        return false;
      }

      return true;
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    readyRef.current = true;
    setReady(true);

    const target = containerRef.current;
    // xterm measures its viewport asynchronously after open. A discarded
    // React mount must not start that work on a renderer already disposed.
    queueMicrotask(() => {
      if (!target || terminalRef.current !== terminal) return;
      terminal.open(target);
      if (target.closest('.terminal-instance-active')) terminal.focus();
    });

    let resizeFrame: number | null = null;
    const fitAndResize = () => {
      if (!target || target.clientHeight < 20 || target.clientWidth < 20 || target.closest('[inert]')) return;
      fitAddon.fit();
      if (readyRef.current) {
        void api.resizeTerminal(sessionId, terminal.cols, terminal.rows);
      }
    };
    const scheduleFitAndResize = () => {
      if (resizeFrame !== null) {
        return;
      }

      resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = null;
        fitAndResize();
      });
    };

    const resizeObserver = new ResizeObserver(() => {
      scheduleFitAndResize();
    });

    if (target) {
      resizeObserver.observe(target);
    }

    const terminalDataDisposable = terminal.onData((value) => {
      if (!readyRef.current) {
        return;
      }

      void api.writeTerminal(sessionId, value);
    });

    const unregisterSink = registerSink(sessionId, (event, source) => {
      if (!terminalRef.current) {
        return;
      }

      if (event.type === 'data') {
        pendingWriteRef.current += event.data;
        if (pendingWriteFrameRef.current === null) {
          pendingWriteFrameRef.current = window.requestAnimationFrame(() => {
            pendingWriteFrameRef.current = null;
            const output = pendingWriteRef.current;
            pendingWriteRef.current = '';
            if (output !== '') {
              terminalRef.current?.write(output);
            }
          });
        }
        return;
      }

      if (event.type === 'error') {
        terminalRef.current.writeln(`\r\n[terminal] ${event.message}`);
        if (source === 'live') {
          onStatusMessage(event.message);
        }
        return;
      }

      terminalRef.current.writeln('\r\n[terminal] session ended');
      readyRef.current = false;
      setReady(false);
    });

    scheduleFitAndResize();

    return () => {
      if (resizeFrame !== null) {
        window.cancelAnimationFrame(resizeFrame);
      }
      if (pendingWriteFrameRef.current !== null) {
        window.cancelAnimationFrame(pendingWriteFrameRef.current);
      }

      pendingWriteFrameRef.current = null;
      pendingWriteRef.current = '';
      unregisterSink();
      terminalDataDisposable.dispose();
      resizeObserver.disconnect();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [copySelection, onStatusMessage, pasteClipboard, registerSink, sessionId]);

  useEffect(() => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!terminal || !fitAddon) {
      return;
    }

    terminal.options.fontSize = getScaledFontSize(14, fontScale);
    if (!terminal.element || containerRef.current?.closest('[inert]')) return;
    fitAddon.fit();

    if (readyRef.current) {
      void api.resizeTerminal(sessionId, terminal.cols, terminal.rows);
    }
  }, [fontScale, sessionId]);

  useEffect(() => {
    if (!active || !terminalRef.current?.element || containerRef.current?.closest('[inert]')) {
      return;
    }

    terminalRef.current.focus();
    fitAddonRef.current?.fit();

    if (readyRef.current && terminalRef.current) {
      void api.resizeTerminal(sessionId, terminalRef.current.cols, terminalRef.current.rows);
    }
  }, [active, sessionId]);

  return (
    <div
      className={`terminal-instance ${active ? 'terminal-instance-active' : ''}`}
      onMouseDown={onActivate}
    >
      <div
        className="terminal-surface"
        ref={containerRef}
        onContextMenu={(event) => {
          event.preventDefault();
          onActivate();
          const bounds = event.currentTarget.getBoundingClientRect();
          setContextMenu({
            canCopy: terminalRef.current?.hasSelection() ?? false,
            x: Math.min(event.clientX - bounds.left, Math.max(0, bounds.width - 148)),
            y: Math.min(event.clientY - bounds.top, Math.max(0, bounds.height - 78)),
          });
        }}
      />
      {contextMenu ? (
        <div
          className="terminal-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            disabled={!contextMenu.canCopy}
            onClick={() => {
              setContextMenu(null);
              void copySelection();
            }}
          >
            <span>Copy</span>
            <kbd>Ctrl+Shift+C</kbd>
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              setContextMenu(null);
              void pasteClipboard();
            }}
          >
            <span>Paste</span>
            <kbd>Ctrl+Shift+V</kbd>
          </button>
        </div>
      ) : null}
      {!ready ? <div className="terminal-pane-status">Session ended</div> : null}
    </div>
  );
}
