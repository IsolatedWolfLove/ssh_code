import type { FileOperationEvent } from '../../../shared/contracts';
import type { useTransfers } from '../hooks/useTransfers';
import api from '../lib/api';

type Transfers = ReturnType<typeof useTransfers>;

function getFileOperationLabel(kind: FileOperationEvent['kind']): string {
  switch (kind) {
    case 'upload':
      return 'Upload';
    case 'download':
      return 'Download';
    default:
      return 'Delete';
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const precision = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[unit]}`;
}

function formatRate(bytesPerSecond: number | undefined): string | null {
  if (bytesPerSecond === undefined || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return null;
  }
  return `${formatBytes(bytesPerSecond)}/s`;
}

function formatEta(seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  const total = Math.round(seconds);
  if (total < 60) {
    return `${total}s`;
  }
  const minutes = Math.floor(total / 60);
  if (minutes < 60) {
    return `${minutes}m ${total % 60}s`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function TransferStatus({ transfers }: { transfers: Transfers }) {
  const {
    downloadQueue, downloadQueueOpen, setDownloadQueueOpen, idleTransferSnapshot,
    visibleFileOperations, retryFileOperation, cancelIdleGroup,
  } = transfers;

  const groups = idleTransferSnapshot?.manualGroups ?? [];
  const checking = downloadQueue.status === 'running' && downloadQueue.totalItems === 0;

  function controls(operation: FileOperationEvent) {
    if (operation.status === 'running' && operation.kind !== 'delete') {
      return (
        <button className="status-inline-button" onClick={() => void api.cancelFileOperation(operation.operationId)}>
          Cancel
        </button>
      );
    }
    if (operation.retryable) {
      return <button className="status-inline-button" onClick={() => retryFileOperation(operation)}>Retry</button>;
    }
    return null;
  }

  return (
    <>
      {downloadQueue.operations.length > 0 || groups.length > 0 ? (
        <div className="download-queue-control">
          <button
            type="button"
            className={`statusbar-section statusbar-file-op statusbar-file-op-${downloadQueue.status ?? 'completed'} statusbar-queue-button`}
            onClick={() => setDownloadQueueOpen((open) => !open)}
            aria-expanded={downloadQueueOpen}
          >
            <span>
              {checking ? 'Checking downloads…' : downloadQueue.operations.length > 0
                ? `Download ${downloadQueue.completedItems}/${downloadQueue.totalItems}`
                : 'Downloads'}
              {groups.length > 0
                ? ` · ${groups.length} idle task${groups.length === 1 ? '' : 's'}`
                : ''}
            </span>
            {downloadQueue.status === 'running' && downloadQueue.totalBytes > 0 ? (
              <div className="statusbar-transfer">
                <progress
                  className="statusbar-transfer-bar"
                  max={downloadQueue.totalBytes}
                  value={downloadQueue.transferredBytes}
                />
                <span className="statusbar-transfer-detail">
                  {Math.min(100, Math.floor((downloadQueue.transferredBytes / downloadQueue.totalBytes) * 100))}% ·{' '}
                  {formatBytes(downloadQueue.transferredBytes)}/{formatBytes(downloadQueue.totalBytes)}
                  {formatRate(downloadQueue.bytesPerSecond) ? ` · ${formatRate(downloadQueue.bytesPerSecond)}` : ''}
                  {formatEta(downloadQueue.etaSeconds) ? ` · ETA ${formatEta(downloadQueue.etaSeconds)}` : ''}
                </span>
              </div>
            ) : null}
          </button>
          {downloadQueueOpen ? (
            <div className="download-queue-popover" role="dialog" aria-label="Download queue">
              <div className="download-queue-heading">Download queue</div>
              <div className="download-queue-list">
                {downloadQueue.operations.map((operation) => (
                  <div key={operation.operationId} className="download-queue-item">
                    <div className="download-queue-item-copy">
                      <span className="download-queue-path" title={operation.currentPath ?? operation.sourcePath}>
                        {operation.currentPath ?? operation.sourcePath}
                      </span>
                      <span>
                        {operation.status === 'running'
                          ? `Downloading · ${operation.completedItems + operation.skippedItems}/${operation.totalItems}`
                          : operation.error ?? operation.message}
                      </span>
                    </div>
                    {controls(operation)}
                  </div>
                ))}
                {groups.map((group) => (
                  <details key={`idle-group-${group.rootPath}`} className="download-queue-group">
                    <summary>
                      <span className="download-queue-path" title={group.rootPath}>{group.rootPath}</span>
                      <span>
                        Idle · {group.activePath ? '1 active' : '0 active'}, {group.queuedPaths?.length ?? 0} waiting
                      </span>
                      <button
                        type="button"
                        className="status-inline-button"
                        onClick={(event) => {
                          event.preventDefault();
                          void cancelIdleGroup(group.rootPath);
                        }}
                      >
                        Cancel all
                      </button>
                    </summary>
                    <div className="download-queue-group-items">
                      {group.activePath ? <span>{group.activePath} · Downloading</span> : null}
                      {group.queuedPaths?.map((remotePath) => <span key={remotePath}>{remotePath} · Waiting</span>)}
                    </div>
                  </details>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {visibleFileOperations.length > 0 ? (
        <div className="statusbar-file-operations" aria-label="File operations">
          {visibleFileOperations.map((operation) => (
            <div
              key={operation.operationId}
              className={`statusbar-section statusbar-file-op statusbar-file-op-${operation.status}`}
            >
              <span title={operation.currentPath ?? operation.sourcePath}>
                {getFileOperationLabel(operation.kind)} {operation.totalItems > 0 && <> {operation.completedItems + operation.skippedItems}/{operation.totalItems}</>}
              </span>
              {operation.status === 'running' &&
              typeof operation.totalBytes === 'number' &&
              operation.totalBytes > 0 ? (
                (() => {
                  const transferred = operation.transferredBytes ?? 0;
                  const total = operation.totalBytes;
                  const pct = Math.min(100, Math.floor((transferred / total) * 100));
                  const rate = formatRate(operation.bytesPerSecond);
                  const eta = formatEta(operation.etaSeconds);
                  return (
                    <div className="statusbar-transfer">
                      <progress className="statusbar-transfer-bar" max={total} value={transferred} />
                      <span className="statusbar-transfer-detail">
                        {pct}% · {formatBytes(transferred)}/{formatBytes(total)}
                        {rate ? ` · ${rate}` : ''}
                        {eta ? ` · ETA ${eta}` : ''}
                      </span>
                    </div>
                  );
                })()
              ) : (
                <span>{operation.error ?? operation.message}</span>
              )}
              {controls(operation)}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function TransferConflictDialog({ transfers }: { transfers: Transfers }) {
  const { conflictDialog, closeConflictDialog, resolveConflictDialog } = transfers;
  if (!conflictDialog) return null;
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeConflictDialog();
        }
      }}
    >
      <div className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="conflict-dialog-title">
        <div className="dialog-header">
          <div>
            <h2 id="conflict-dialog-title">Conflicting Files</h2>
            <p>{conflictDialog.conflicts.length} existing item(s) found. Choose how to proceed.</p>
          </div>
        </div>
        <div className="conflict-list">
          {conflictDialog.conflicts.slice(0, 8).map((conflict) => (
            <div key={conflict.path} className="conflict-list-item">
              <strong>{conflict.kind}</strong>
              <span>{conflict.path}</span>
            </div>
          ))}
          {conflictDialog.conflicts.length > 8 ? (
            <div className="conflict-list-item">
              <span>+{conflictDialog.conflicts.length - 8} more</span>
            </div>
          ) : null}
        </div>
        <div className="dialog-actions">
          <button type="button" className="secondary-button" onClick={closeConflictDialog}>
            Cancel
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              void resolveConflictDialog('skip');
            }}
          >
            Skip Existing
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              void resolveConflictDialog('overwrite');
            }}
          >
            Overwrite
          </button>
        </div>
      </div>
    </div>
  );
}
