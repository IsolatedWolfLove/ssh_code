import { useRef, useState, type RefObject } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import type { TerminalPanelHandle } from '../components/TerminalPanel';

function usePanel() {
  const ref = useRef<ImperativePanelHandle>(null);
  const [hidden, setHidden] = useState(false);
  return {
    hidden,
    props: {
      ref, collapsible: true,
      onCollapse: () => setHidden(true),
      onExpand: () => setHidden(false),
    },
    show: () => ref.current?.expand(),
    hide: () => ref.current?.collapse(),
    toggle: () => ref.current?.isCollapsed() ? ref.current.expand() : ref.current?.collapse(),
  };
}

export function useWorkspaceLayout(terminal: RefObject<TerminalPanelHandle | null>) {
  const files = usePanel();
  const editor = usePanel();
  const shell = usePanel();

  function openTerminal(create = false) {
    shell.show();
    terminal.current?.focusOrCreate(create);
  }

  function toggleTerminal() {
    if (shell.hidden || !terminal.current?.hasSessions()) openTerminal();
    else shell.hide();
  }

  return { files, editor, shell, openTerminal, toggleTerminal };
}
