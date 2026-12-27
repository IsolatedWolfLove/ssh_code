import { Modal } from './Modal';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SearchRemoteFilesResult } from '../../../shared/contracts';
import api from '../lib/api';
import { getErrorMessage } from '../lib/workspace';
import { SearchDialog } from './SearchDialog';

interface Props {
  connectionId: string;
  workspacePath: string;
  onClose: () => void;
  openFile: (path: string, target: { line: number; column: number }) => Promise<void>;
  setStatusMessage: (message: string) => void;
}

// Isolate rendering failures in search results from terminals and unsaved editor tabs.
class SearchBoundary extends Component<{ children: ReactNode; onClose: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Modal labelledBy="search-error" onDismiss={this.props.onClose}>
        <p id="search-error">Unable to display search results.</p>
        <button className="secondary-button" onClick={this.props.onClose}>Close</button>
      </Modal>
    );
  }
}

export function WorkspaceSearch({ connectionId, workspacePath, onClose, openFile, setStatusMessage }: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchRemoteFilesResult | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const groupedSearchResults = useMemo(() => {
    const grouped = new Map<string, SearchRemoteFilesResult['matches']>();
    for (const match of searchResults?.matches ?? []) {
      const items = grouped.get(match.path);
      if (items) {
        items.push(match);
      } else {
        grouped.set(match.path, [match]);
      }
    }
    return [...grouped.entries()];
  }, [searchResults]);

  const current = useRef<string | null>(null);
  useEffect(() => () => {
    const id = current.current;
    current.current = null;
    if (id) void api.cancelFileOperation(id).catch(() => undefined);
  }, []);

  async function runSearch() {
    const query = searchQuery.trim();
    if (!query || current.current) return;
    const operationId = crypto.randomUUID();
    current.current = operationId;
    setSearchBusy(true);
    setSearchResults(null);
    try {
      const result = await api.searchInFiles({
        rootPath: workspacePath, query, caseSensitive: searchCaseSensitive, operationId,
      }, connectionId);
      if (current.current !== operationId) return;
      const matches = result.matches ?? [];
      setSearchResults({ ...result, matches });
      setStatusMessage(`Found ${matches.length} matches for "${query}"${result.truncated ? ' (truncated)' : ''}`);
    } catch (error) {
      if (current.current === operationId) setStatusMessage(getErrorMessage(error, 'Search failed'));
    } finally {
      if (current.current === operationId) {
        current.current = null;
        setSearchBusy(false);
      }
    }
  }

  return (
    <SearchBoundary onClose={onClose}>
      <SearchDialog
        isBusy={searchBusy}
        query={searchQuery}
        caseSensitive={searchCaseSensitive}
        workspacePath={workspacePath}
        groupedResults={groupedSearchResults}
        resultCount={searchResults?.matches.length ?? 0}
        truncated={searchResults?.truncated ?? false}
        onChangeQuery={setSearchQuery}
        onToggleCaseSensitive={setSearchCaseSensitive}
        onClose={onClose}
        onRunSearch={() => {
          void runSearch();
        }}
        onOpenMatch={(path, line, column) => {
          onClose();
          void openFile(path, { line, column });
        }}
      />
    </SearchBoundary>
  );
}
