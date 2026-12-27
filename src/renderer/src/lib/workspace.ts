import { useCallback, useRef } from 'react';

export function getErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return fallback;
}

export function detectLanguage(remotePath: string): string {
  const extension = remotePath.split('.').pop()?.toLowerCase() ?? '';

  const byExtension: Record<string, string> = {
    c: 'c',
    cc: 'cpp',
    cpp: 'cpp',
    css: 'css',
    go: 'go',
    h: 'c',
    hpp: 'cpp',
    html: 'html',
    java: 'java',
    js: 'javascript',
    json: 'json',
    md: 'markdown',
    py: 'python',
    rs: 'rust',
    sh: 'shell',
    sql: 'sql',
    ts: 'typescript',
    tsx: 'typescript',
    txt: 'plaintext',
    xml: 'xml',
    yaml: 'yaml',
    yml: 'yaml',
  };

  return byExtension[extension] ?? 'plaintext';
}

export function buildTabId(connectionId: string, remotePath: string): string {
  return `${connectionId}:${remotePath}`;
}

export function getParentPath(remotePath: string): string {
  return remotePath.includes('/') ? remotePath.slice(0, remotePath.lastIndexOf('/')) || '/' : '/';
}

export function getWorkspaceName(remotePath: string): string {
  return remotePath === '/' ? '/' : remotePath.split('/').filter(Boolean).pop() ?? remotePath;
}

export function remapPathAfterRename(fromPath: string, toPath: string, currentPath: string): string | null {
  if (currentPath === fromPath) {
    return toPath;
  }

  const prefix = `${fromPath}/`;
  if (!currentPath.startsWith(prefix)) {
    return null;
  }

  return `${toPath}${currentPath.slice(fromPath.length)}`;
}

export function mergeWorkspacePaths(existingPaths: string[], nextPath: string): string[] {
  const workspacePath = nextPath.trim();
  if (workspacePath === '') {
    return existingPaths;
  }

  return [workspacePath, ...existingPaths.filter((path) => path !== workspacePath)].slice(0, 6);
}

export function useStableCallback<Args extends unknown[], Return>(
  callback: (...args: Args) => Return,
): (...args: Args) => Return {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  return useCallback((...args: Args) => callbackRef.current(...args), []);
}
