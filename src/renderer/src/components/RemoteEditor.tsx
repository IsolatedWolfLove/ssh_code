import { Editor, type OnMount } from '@monaco-editor/react';
import { RefreshCw } from 'lucide-react';
import type * as MonacoEditor from 'monaco-editor';
import { useEffect, useState } from 'react';

import type { EditorTabItem } from './EditorTabs';
import { monaco } from '../monaco';
import { getScaledFontSize, useWindowFontScale } from '../window-font-scale';

interface RemoteEditorProps {
  isLoadingFile: boolean;
  language: string;
  tab: EditorTabItem;
  revealTarget?: { line: number; column: number } | null;
  onRevealed: () => void;
  onChange: (nextContent: string | undefined) => void;
}

const EDITOR_OPTIONS = {
  automaticLayout: true,
  fontFamily: '"IBM Plex Mono", "JetBrains Mono", monospace',
  fontSize: getScaledFontSize(14),
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  padding: { top: 12 },
  smoothScrolling: true,
  tabSize: 2,
};

let themeDefined = false;

const handleMount: OnMount = (editor) => {
  if (!themeDefined) {
    monaco.editor.defineTheme('ssh-studio', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#11151e',
        'editor.foreground': '#dbe7f2',
        'editorLineNumber.foreground': '#7e89a3',
        'editorLineNumber.activeForeground': '#dbe7f2',
        'editorCursor.foreground': '#9cb2ff',
        'editor.selectionBackground': '#344573',
      },
    });
    themeDefined = true;
  }

  monaco.editor.setTheme('ssh-studio');
  editor.focus();
};

export function RemoteEditor({ isLoadingFile, language, tab, revealTarget, onRevealed, onChange }: RemoteEditorProps) {
  const [editor, setEditor] = useState<MonacoEditor.editor.IStandaloneCodeEditor | null>(null);
  const fontScale = useWindowFontScale();

  const handleEditorMount: OnMount = (editor, monacoInstance) => {
    setEditor(editor);
    handleMount(editor, monacoInstance);
  };

  useEffect(() => {
    if (!editor || !revealTarget) {
      return;
    }

    editor.setPosition({
      lineNumber: revealTarget.line,
      column: revealTarget.column,
    });
    editor.revealLineInCenter(revealTarget.line);
    editor.focus();
    onRevealed();
  }, [editor, revealTarget, onRevealed, tab.id]);

  useEffect(() => {
    editor?.updateOptions({ fontSize: getScaledFontSize(14, fontScale) });
  }, [editor, fontScale]);

  return (
    <Editor
      path={`ssh://${tab.connectionId}${tab.path}`}
      language={language}
      value={tab.content}
      onMount={handleEditorMount}
      onChange={onChange}
      theme="ssh-studio"
      loading={
        <div className="editor-loading">
          <RefreshCw className={isLoadingFile ? 'spin' : ''} size={16} />
          <span>Loading editor</span>
        </div>
      }
      options={EDITOR_OPTIONS}
    />
  );
}

export default RemoteEditor;
