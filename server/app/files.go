package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	internalsftp "github.com/IsolatedWolfLove/ssh-studio-server/internal/sftp"
)

// --- SFTP file operations --------------------------------------------------

func (a *App) sftpClient(connectionID string) (internalsftp.FileSystem, error) {
	session, err := a.manager.Get(connectionID)
	if err != nil {
		return nil, err
	}
	client := session.SFTP()
	if client == nil {
		return nil, fmt.Errorf("no active SFTP session")
	}
	return client, nil
}

// ReadDir uses SFTP or the shell filesystem selected during connection.
func (a *App) ReadDir(connectionID, remotePath string) ([]RemoteDirectoryEntry, error) {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return nil, err
	}

	entries, err := internalsftp.ReadDir(client, remotePath)
	if err != nil {
		return nil, err
	}

	result := make([]RemoteDirectoryEntry, 0, len(entries))
	for _, entry := range entries {
		out := RemoteDirectoryEntry{Name: entry.Name, Path: entry.Path, Kind: string(entry.Kind)}
		if entry.HasSize {
			size := entry.Size
			out.Size = &size
		}
		if entry.HasModifiedAt {
			modifiedAt := entry.ModifiedAt
			out.ModifiedAt = &modifiedAt
		}
		result = append(result, out)
	}
	return result, nil
}

// ReadFile mirrors readFile in ssh-session.ts's SFTP path.
func (a *App) ReadFile(connectionID, remotePath string) (RemoteFilePayload, error) {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return RemoteFilePayload{}, err
	}
	content, err := internalsftp.ReadFile(client, remotePath)
	if errors.Is(err, internalsftp.ErrTextUnsupported) {
		tail, err := internalsftp.ReadLogTail(client, remotePath)
		if err != nil {
			return RemoteFilePayload{}, err
		}
		return RemoteFilePayload{Path: remotePath, Content: tail, TailPreview: true}, nil
	}
	if err != nil {
		return RemoteFilePayload{}, err
	}
	return RemoteFilePayload{Path: remotePath, Content: content, Revision: internalsftp.TextRevision(content)}, nil
}

// WriteFileAtomic mirrors writeFileAtomic in ssh-session.ts.
func (a *App) WriteFileAtomic(connectionID string, input SaveRemoteFileInput) (SaveRemoteFileResult, error) {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return SaveRemoteFileResult{}, err
	}
	conflict, err := internalsftp.SaveText(client, input.Path, input.Content, input.ExpectedRevision)
	if err != nil {
		return SaveRemoteFileResult{}, err
	}
	if conflict != nil {
		return SaveRemoteFileResult{Path: input.Path, Conflict: &RemoteFilePayload{Path: input.Path, Content: *conflict, Revision: internalsftp.TextRevision(*conflict)}}, nil
	}
	return SaveRemoteFileResult{Path: input.Path, Revision: internalsftp.TextRevision(input.Content), SavedAt: time.Now().UTC().Format(time.RFC3339)}, nil
}

// CreateEntry mirrors createEntry in ssh-session.ts.
func (a *App) CreateEntry(connectionID string, input CreateRemoteEntryInput) (RemoteDirectoryEntry, error) {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return RemoteDirectoryEntry{}, err
	}
	entry, err := internalsftp.CreateEntry(client, input.ParentPath, input.Name, internalsftp.EntryKind(input.Kind))
	if err != nil {
		return RemoteDirectoryEntry{}, err
	}
	out := RemoteDirectoryEntry{Name: entry.Name, Path: entry.Path, Kind: string(entry.Kind)}
	if entry.HasSize {
		size := entry.Size
		out.Size = &size
	}
	return out, nil
}

// RenameEntry mirrors renameEntry in ssh-session.ts.
func (a *App) RenameEntry(connectionID string, input RenameRemoteEntryInput) (RemoteDirectoryEntry, error) {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return RemoteDirectoryEntry{}, err
	}
	entry, err := internalsftp.RenameEntry(client, input.Path, input.NextName)
	if err != nil {
		return RemoteDirectoryEntry{}, err
	}
	out := RemoteDirectoryEntry{Name: entry.Name, Path: entry.Path, Kind: string(entry.Kind)}
	if entry.HasSize {
		size := entry.Size
		out.Size = &size
	}
	if entry.HasModifiedAt {
		modifiedAt := entry.ModifiedAt
		out.ModifiedAt = &modifiedAt
	}
	return out, nil
}

// DeleteEntry mirrors deleteEntry in ssh-session.ts.
func (a *App) DeleteEntry(connectionID string, input DeleteRemoteEntryInput) error {
	client, err := a.sftpClient(connectionID)
	if err != nil {
		return err
	}

	operationID := input.OperationID
	if operationID == "" {
		operationID = newID()
	}

	a.emitFileOperationEvent(FileOperationEvent{
		ConnectionID: connectionID, OperationID: operationID, Kind: "delete", Status: "running",
		SourcePath: input.Path, TargetPath: input.Path,
		Message: fmt.Sprintf("Deleting %s", input.Path), TotalItems: 1,
	})

	if err := internalsftp.DeleteEntry(client, input.Path); err != nil {
		a.emitFileOperationEvent(FileOperationEvent{
			ConnectionID: connectionID, OperationID: operationID, Kind: "delete", Status: "failed",
			SourcePath: input.Path, TargetPath: input.Path,
			Message: fmt.Sprintf("Delete failed for %s", input.Path),
			Error:   err.Error(), Retryable: true, TotalItems: 1,
		})
		return err
	}

	a.emitFileOperationEvent(FileOperationEvent{
		ConnectionID: connectionID, OperationID: operationID, Kind: "delete", Status: "completed",
		SourcePath: input.Path, TargetPath: input.Path,
		Message: fmt.Sprintf("Deleted %s", input.Path), CompletedItems: 1, TotalItems: 1,
	})
	return nil
}

// CancelFileOperation mirrors the cancel path wired through
// registerOperationCancel in ssh-session.ts.
func (a *App) CancelFileOperation(operationID string) error {
	a.cancelMu.Lock()
	cancel, ok := a.cancelFuncs[operationID]
	a.cancelMu.Unlock()
	if ok {
		cancel()
	}
	return nil
}

func (a *App) registerCancel(operationID string, cancel context.CancelFunc) {
	a.cancelMu.Lock()
	a.cancelFuncs[operationID] = cancel
	a.cancelMu.Unlock()
}

func (a *App) unregisterCancel(operationID string) {
	a.cancelMu.Lock()
	delete(a.cancelFuncs, operationID)
	a.cancelMu.Unlock()
}
