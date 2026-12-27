import { useEffect, useRef } from 'react';
import { monaco } from '../monaco';

export default function CompareEdits({ remote, local }: { remote: string; local: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    const editor = monaco.editor.createDiffEditor(container.current, {
      readOnly: true,
      renderSideBySide: true,
      ignoreTrimWhitespace: false,
      automaticLayout: true,
      theme: 'ssh-studio',
    });
    const original = monaco.editor.createModel(remote, 'plaintext');
    const modified = monaco.editor.createModel(local, 'plaintext');
    const comparison = editor.createViewModel({ original, modified });
    editor.setModel(comparison);
    return () => {
      // Cancel pending diff work before the worker loses its text models.
      editor.setModel(null);
      comparison.dispose();
      editor.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [remote, local]);
  return <div ref={container} style={{ height: '55vh' }} />;
}
