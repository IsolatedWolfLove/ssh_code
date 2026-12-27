import { lazy, Suspense } from 'react';
import type { useEditorTabs } from '../hooks/useEditorTabs';

const CompareEdits = lazy(() => import('./CompareEdits'));

export function EditorDialogs({ editor }: { editor: ReturnType<typeof useEditorTabs> }) {
  const { pendingClose, closing, confirmClose, canSave, unsaved, conflict, resolveConflict } = editor;
  if (conflict?.conflict) {
    return (
      <div className="dialog-backdrop">
        <div className="dialog-card edit-conflict" role="dialog" aria-modal="true" aria-labelledby="edit-conflict-title">
          <div className="dialog-header">
            <div>
              <h2 id="edit-conflict-title">File changed on the server</h2>
              <p>{conflict.path} · Remote version on the left, your edits on the right. Auto save paused.</p>
            </div>
          </div>
          <Suspense fallback={<p>Comparing changes…</p>}>
            <CompareEdits remote={conflict.conflict.content} local={conflict.content} />
          </Suspense>
          <div className="dialog-actions">
            <button className="secondary-button" onClick={() => resolveConflict('cancel')}>Keep editing</button>
            <button className="secondary-button" onClick={() => resolveConflict('remote')}>Use remote</button>
            <button className="primary-button" onClick={() => resolveConflict('local')}>Overwrite remote</button>
          </div>
        </div>
      </div>
    );
  }
  if (!pendingClose) return null;
  return (
    <div className="dialog-backdrop">
      <div className="dialog-card" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title">
        <div className="dialog-header">
          <div>
            <h2 id="unsaved-title">Save changes before closing?</h2>
            {unsaved.map(tab => <p key={tab.id}>{tab.path}</p>)}
            {!canSave && <p>Reconnect to save your changes.</p>}
          </div>
        </div>
        <div className="dialog-actions">
          <button className="secondary-button" disabled={closing} onClick={() => void confirmClose('cancel')}>Cancel</button>
          <button className="secondary-button" disabled={closing} onClick={() => void confirmClose('discard')}>Discard</button>
          <button className="primary-button" disabled={closing || !canSave} onClick={() => void confirmClose('save')}>Save</button>
        </div>
      </div>
    </div>
  );
}
