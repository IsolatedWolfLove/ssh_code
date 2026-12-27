import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  FileConflictItem, FileConflictStrategy, FileOperationEvent, IdleTransferSnapshot, RemoteDirectoryEntry,
} from '../../../shared/contracts';
import api from '../lib/api';
import { getErrorMessage } from '../lib/workspace';

type Transfer =
  | { kind: 'upload'; remotePath: string; localPaths: string[]; conflictStrategy: FileConflictStrategy }
  | { kind: 'download'; remotePath: string; localPath: string; conflictStrategy: FileConflictStrategy };

type Job = Transfer | { kind: 'delete'; entry: RemoteDirectoryEntry };
type Conflict = { transfer: Transfer; conflicts: FileConflictItem[] };

function joinLocalPath(basePath: string, name: string): string {
  const separator = basePath.includes('\\') ? '\\' : '/';
  const normalizedBase = basePath.replace(/[\\/]+$/, '');
  return `${normalizedBase}${separator}${name}`;
}

interface Options {
  connectionId: string | null;
  host: string;
  refreshDirectory: (path: string, force: boolean) => Promise<boolean>;
  onDeleted: (path: string) => Promise<void>;
  canDelete: (path: string) => boolean;
  setStatusMessage: (message: string) => void;
}

export function useTransfers({ connectionId, host, refreshDirectory, onDeleted, canDelete, setStatusMessage }: Options) {
  const [fileOperations, setFileOperations] = useState<FileOperationEvent[]>([]);
  const [downloadQueueOpen, setDownloadQueueOpen] = useState(false);
  const [idleTransferSnapshot, setIdleTransferSnapshot] = useState<IdleTransferSnapshot | null>(null);
  const [conflictDialog, setConflictDialog] = useState<Conflict | null>(null);
  const requests = useMemo(() => new Map<string, Job>(), [connectionId]);
  const finished = useRef(new Set<string>());
  const current = useRef(connectionId);
  current.current = connectionId;
  const active = () => !!connectionId && current.current === connectionId;

  useEffect(() => {
    finished.current.clear();
    setFileOperations([]);
    setConflictDialog(null);
    setDownloadQueueOpen(false);
    setIdleTransferSnapshot(null);
    if (!connectionId) return;
    return api.onFileOperationEvent(event => {
      if (!active() || !requests.has(event.operationId)) return;
      if (event.connectionId && event.connectionId !== connectionId) return;
      if (finished.current.has(event.operationId)) return;
      setFileOperations(previous => {
        const others = previous.filter(item => item.operationId !== event.operationId);
        const running = others.filter(item => item.status === 'running');
        const history = others.filter(item => item.status !== 'running').slice(-5);
        return [...history, ...running, event];
      });
      if (event.status !== 'running') {
        if (event.retryable) finished.current.add(event.operationId);
        else requests.delete(event.operationId);
        setStatusMessage(event.error || event.message);
      }
    });
  }, [connectionId, requests, setStatusMessage]);

  useEffect(() => {
    const visible = new Set(fileOperations.map(item => item.operationId));
    for (const [id] of requests) {
      if (finished.current.has(id) && !visible.has(id)) {
        requests.delete(id);
        finished.current.delete(id);
      }
    }
  }, [fileOperations, requests]);

  useEffect(() => {
    if (!connectionId) {
      setIdleTransferSnapshot(null);
      return;
    }

    let disposed = false;
    const refresh = () => {
      void api
        .getIdleTransferSnapshot()
        .then((snapshot) => {
          if (!disposed) {
            setIdleTransferSnapshot(snapshot);
          }
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [connectionId]);

  const visibleFileOperations = useMemo(() => {
    const nonDownloads = fileOperations.filter((operation) => operation.kind !== 'download');
    const running = nonDownloads.filter((operation) => operation.status === 'running');
    return running.length > 0 ? running : nonDownloads.slice(-1);
  }, [fileOperations]);
  const downloadQueue = useMemo(() => {
    const downloads = fileOperations.filter((operation) => operation.kind === 'download');
    const running = downloads.filter((operation) => operation.status === 'running');
    const operations = running.length > 0 ? running : downloads.slice(-1);
    const totalItems = operations.reduce((total, operation) => total + operation.totalItems, 0);
    const completedItems = operations.reduce(
      (total, operation) => total + operation.completedItems + operation.skippedItems,
      0,
    );
    const totalBytes = operations.reduce((total, operation) => total + (operation.totalBytes ?? 0), 0);
    const transferredBytes = operations.reduce((total, operation) => total + (operation.transferredBytes ?? 0), 0);
    const bytesPerSecond = operations.reduce((total, operation) => total + (operation.bytesPerSecond ?? 0), 0);
    const etaSeconds =
      bytesPerSecond > 0 && totalBytes > transferredBytes ? (totalBytes - transferredBytes) / bytesPerSecond : undefined;

    return {
      operations,
      status: running.length > 0 ? 'running' : operations[0]?.status,
      completedItems,
      totalItems,
      totalBytes,
      transferredBytes,
      bytesPerSecond,
      etaSeconds,
    };
  }, [fileOperations]);

  async function run(job: Job) {
    if (!connectionId || !active()) return;
    const operationId = crypto.randomUUID();
    try {
      if (job.kind === 'delete') {
        const { path, kind } = job.entry;
        if (!canDelete(path)) return;
        const label = kind === 'directory' ? `${path} and all of its contents` : path;
        if (!window.confirm(`Delete ${label} on ${host}? This cannot be undone.`)) return;
        requests.set(operationId, job);
        await api.deleteEntry({ path, operationId }, connectionId);
        if (active()) await onDeleted(path);
        return;
      }

      requests.set(operationId, job);
      const { remotePath, conflictStrategy } = job;
      const input = { operationId, remotePath, conflictStrategy };
      const result = job.kind === 'upload'
        ? await api.uploadLocalEntries({ ...input, localPaths: job.localPaths }, connectionId)
        : await api.downloadEntry({ ...input, localPath: job.localPath }, connectionId);
      if (!active()) return;
      if (result.status === 'conflict') {
        requests.delete(operationId);
        setFileOperations(items => items.filter(item => item.operationId !== operationId));
        setConflictDialog({ transfer: job, conflicts: result.conflicts });
        return;
      }
      if (job.kind === 'upload') await refreshDirectory(remotePath, true);
      const action = job.kind === 'upload' ? 'Uploaded into' : 'Downloaded';
      const skipped = result.skippedItems ? ` (${result.skippedItems} skipped)` : '';
      if (active()) setStatusMessage(`${action} ${remotePath}${skipped}`);
    } catch (error) {
      if (active()) setStatusMessage(getErrorMessage(error, `Unable to ${job.kind}`));
    }
  }

  async function uploadToDirectory(remotePath: string) {
    const localPaths = await api.pickUploadEntries();
    if (localPaths?.length) await run({ kind: 'upload', remotePath, localPaths, conflictStrategy: 'ask' });
  }

  async function downloadEntry(entry: RemoteDirectoryEntry) {
    setStatusMessage(`Choose a local destination for ${entry.path}`);
    const directory = await api.pickDownloadDirectory();
    if (!directory) {
      if (active()) setStatusMessage('Download canceled');
      return;
    }
    await run({ kind: 'download', remotePath: entry.path, localPath: joinLocalPath(directory, entry.name), conflictStrategy: 'ask' });
  }

  async function queueIdleDownload(entry: RemoteDirectoryEntry) {
    if (!connectionId || !active()) return;
    try {
      const snapshot = await api.queueIdleDownload({ remotePath: entry.path }, connectionId);
      if (snapshot && active()) {
        setIdleTransferSnapshot(snapshot);
        setStatusMessage(`Idle download queued (${snapshot.queuedItems} waiting)`);
      }
    } catch (error) {
      if (active()) setStatusMessage(getErrorMessage(error, `Unable to queue ${entry.path}`));
    }
  }

  async function cancelIdleGroup(path: string) {
    if (!active()) return;
    try {
      const snapshot = await api.cancelIdleDownloadGroup(path);
      if (active()) setIdleTransferSnapshot(snapshot);
    } catch (error) {
      if (active()) setStatusMessage(getErrorMessage(error, 'Unable to cancel idle download'));
    }
  }

  function resolveConflictDialog(conflictStrategy: 'skip' | 'overwrite') {
    if (!conflictDialog) return;
    setConflictDialog(null);
    void run({ ...conflictDialog.transfer, conflictStrategy });
  }

  function retryFileOperation(event: FileOperationEvent) {
    const job = requests.get(event.operationId);
    if (job && active() && event.retryable) void run(job);
  }

  return {
    uploadToDirectory, downloadEntry, queueIdleDownload, deleteEntry: (entry: RemoteDirectoryEntry) => run({ kind: 'delete', entry }),
    conflictDialog, closeConflictDialog: () => setConflictDialog(null), resolveConflictDialog, retryFileOperation,
    downloadQueue, downloadQueueOpen, setDownloadQueueOpen, visibleFileOperations, idleTransferSnapshot, cancelIdleGroup,
  };
}
