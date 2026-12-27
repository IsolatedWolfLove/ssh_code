import { useRemoteLanguageServer } from '../use-remote-language-server';

export default function LanguageStatus(props: Parameters<typeof useRemoteLanguageServer>[0]) {
  const languageServerState = useRemoteLanguageServer(props);
  return (
    <div className={`statusbar-section statusbar-lsp statusbar-lsp-${languageServerState.status}`} title={languageServerState.message}>
      <span>
        LSP {languageServerState.status === 'ready'
          ? 'Ready'
          : languageServerState.status === 'starting'
            ? 'Starting'
            : languageServerState.status === 'unavailable'
              ? 'Unavailable'
              : languageServerState.status === 'error'
                ? 'Error'
                : 'Idle'}
      </span>
    </div>
  );
}
