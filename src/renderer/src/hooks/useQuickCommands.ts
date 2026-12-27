import { useState, type RefObject } from 'react';
import type { QuickCommandItem } from '../components/QuickCommandsDialog';
import type { TerminalPanelHandle } from '../components/TerminalPanel';

const QUICK_COMMANDS_STORAGE_KEY = 'ssh-studio.quick-commands.v1';

function createQuickCommandId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isQuickCommandItem(value: unknown): value is QuickCommandItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as QuickCommandItem).id === 'string' &&
    typeof (value as QuickCommandItem).name === 'string' &&
    typeof (value as QuickCommandItem).command === 'string'
  );
}

function loadQuickCommands(): QuickCommandItem[] {
  try {
    const raw = window.localStorage.getItem(QUICK_COMMANDS_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value)
      ? value.filter(isQuickCommandItem).filter((item) => item.name.trim() !== '' && item.command.trim() !== '')
      : [];
  } catch {
    return [];
  }
}

function saveQuickCommands(commands: QuickCommandItem[]): void {
  try {
    window.localStorage.setItem(QUICK_COMMANDS_STORAGE_KEY, JSON.stringify(commands));
  } catch {
    // Keep command editing usable even if local storage is unavailable.
  }
}

export function useQuickCommands(
  terminalPanelRef: RefObject<TerminalPanelHandle | null>,
  setStatusMessage: (message: string) => void,
) {
  const [quickCommandsDialogOpen, setQuickCommandsDialogOpen] = useState(false);
  const [quickCommands, setQuickCommands] = useState<QuickCommandItem[]>(() => loadQuickCommands());
  function openQuickCommandsDialog(): void {
    setQuickCommandsDialogOpen(true);
  }

  function addQuickCommand(input: { name: string; command: string }): void {
    const nextCommand: QuickCommandItem = {
      id: createQuickCommandId(),
      name: input.name.trim(),
      command: input.command.trim(),
    };

    setQuickCommands((previous) => {
      const nextCommands = [nextCommand, ...previous].slice(0, 40);
      saveQuickCommands(nextCommands);
      return nextCommands;
    });
    setStatusMessage(`Added quick command ${nextCommand.name}`);
  }

  function deleteQuickCommand(commandId: string): void {
    setQuickCommands((previous) => {
      const deletedCommand = previous.find((command) => command.id === commandId);
      const nextCommands = previous.filter((command) => command.id !== commandId);
      saveQuickCommands(nextCommands);
      if (deletedCommand) {
        setStatusMessage(`Deleted quick command ${deletedCommand.name}`);
      }
      return nextCommands;
    });
  }

  function runQuickCommand(command: QuickCommandItem): void {
    void terminalPanelRef.current?.runCommand(command.command, command.name);
    setQuickCommandsDialogOpen(false);
  }

  return {
    quickCommandsDialogOpen, setQuickCommandsDialogOpen, quickCommands,
    openQuickCommandsDialog, addQuickCommand, deleteQuickCommand, runQuickCommand,
  };
}
