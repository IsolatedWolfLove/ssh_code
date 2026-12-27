package app

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"time"

	fs "github.com/IsolatedWolfLove/ssh-studio-server/internal/sftp"
)

func validateStrategy(s string) error {
	if s != "" && s != "ask" && s != "skip" && s != "overwrite" {
		return fmt.Errorf("invalid conflict strategy")
	}
	return nil
}

func (a *App) UploadLocalEntries(id string, input UploadLocalEntriesInput) (FileOperationResult, error) {
	if e := validateStrategy(input.ConflictStrategy); e != nil {
		return FileOperationResult{}, e
	}
	c, e := a.sftpClient(id)
	if e != nil {
		return FileOperationResult{}, e
	}
	source := ""
	if len(input.LocalPaths) > 0 {
		source = input.LocalPaths[0]
	}
	plan := func(ctx context.Context, totals *transferTotals) error {
		for _, local := range input.LocalPaths {
			if err := uploadConflicts(ctx, c, local, path.Join(input.RemotePath, filepath.Base(local)), totals); err != nil {
				return err
			}
		}
		return nil
	}
	return a.transfer(id, input.OperationID, "upload", source, input.RemotePath, input.ConflictStrategy, plan, func(opts fs.TransferOptions) error {
		for _, local := range input.LocalPaths {
			info, e := os.Lstat(local)
			if e != nil {
				return e
			}
			remote := path.Join(input.RemotePath, filepath.Base(local))
			if info.IsDir() {
				e = fs.UploadDirectory(c, local, remote, opts)
			} else {
				e = fs.UploadFile(c, local, remote, opts)
			}
			if e != nil {
				return e
			}
		}
		return nil
	})
}

func (a *App) DownloadEntry(id string, input DownloadRemoteEntryInput) (FileOperationResult, error) {
	if e := validateStrategy(input.ConflictStrategy); e != nil {
		return FileOperationResult{}, e
	}
	c, e := a.sftpClient(id)
	if e != nil {
		return FileOperationResult{}, e
	}
	plan := func(ctx context.Context, totals *transferTotals) error {
		return downloadConflicts(ctx, c, input.RemotePath, input.LocalPath, totals)
	}
	return a.transfer(id, input.OperationID, "download", input.RemotePath, input.LocalPath, input.ConflictStrategy, plan, func(opts fs.TransferOptions) error {
		info, e := c.Lstat(input.RemotePath)
		if e != nil {
			return e
		}
		if info.IsDir() {
			return fs.DownloadDirectory(c, input.RemotePath, input.LocalPath, opts)
		}
		return fs.DownloadFile(c, input.RemotePath, input.LocalPath, opts)
	})
}

func (a *App) transfer(id, operationID, kind, source, target, strategy string, plan func(context.Context, *transferTotals) error, run func(fs.TransferOptions) error) (FileOperationResult, error) {
	if operationID == "" {
		operationID = newID()
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.registerCancel(operationID, cancel)
	defer a.unregisterCancel(operationID)
	services, e := a.getServices(id)
	if e != nil {
		return FileOperationResult{}, e
	}
	done := services.idle.Governor().BeginForeground()
	defer done()
	rate := fs.NewRateEstimator()
	var transferred int64

	event := FileOperationEvent{ConnectionID: id, OperationID: operationID, Kind: kind, Status: "running", SourcePath: source, TargetPath: target, Message: "Checking files…", Transport: "sftp"}
	if client, e := a.sftpClient(id); e == nil {
		if _, shell := client.(*fs.ShellClient); shell {
			event.Transport = "shell"
		}
	}
	a.emitFileOperationEvent(event)
	fail := func(err error) (FileOperationResult, error) {
		event.Status = "failed"
		if fs.IsCanceled(err) || ctx.Err() != nil {
			event.Status = "canceled"
		}
		event.Error = err.Error()
		event.Message = event.Status + ": " + source
		event.Retryable = true
		a.emitFileOperationEvent(event)
		return FileOperationResult{}, err
	}
	totals := transferTotals{skip: strategy == "skip"}
	if err := plan(ctx, &totals); err != nil {
		return fail(err)
	}
	if err := ctx.Err(); err != nil {
		return fail(err)
	}
	if len(totals.conflicts) > 0 && (strategy == "" || strategy == "ask") {
		return FileOperationResult{Status: "conflict", Conflicts: totals.conflicts}, nil
	}
	event.TotalItems = totals.items
	bytes := totals.bytes
	event.Message = "Transferring " + source
	emitter := fs.NewThrottledEmitter(func() {
		n := transferred
		event.TransferredBytes = &n
		event.TotalBytes = &bytes
		bps, _ := rate.BytesPerSecond()
		event.BytesPerSecond = &bps
		eta, _ := rate.EtaSeconds(n, bytes)
		event.EtaSeconds = &eta
		a.emitFileOperationEvent(event)
	})
	emitter.MaybeEmit(true)
	e = run(fs.TransferOptions{
		Ctx:          ctx,
		SkipExisting: strategy != "overwrite",
		OnSkip:       func() { event.SkippedItems++; emitter.MaybeEmit(false) },
		OnComplete:   func() { event.CompletedItems++; emitter.MaybeEmit(false) },
		OnProgress: func(p string, n int64) {
			transferred += n
			rate.Record(transferred, time.Now())
			event.CurrentPath = p
			emitter.MaybeEmit(false)
		},
	})
	if e != nil {
		return fail(e)
	}
	event.Status = "completed"
	event.Message = "Completed " + source
	emitter.MaybeEmit(true)
	return FileOperationResult{Status: "completed", SkippedItems: event.SkippedItems}, nil
}
