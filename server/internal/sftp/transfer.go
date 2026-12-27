package sftp

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/IsolatedWolfLove/ssh-studio-server/internal/localfile"
)

// ProgressCallback is invoked as bytes move during an upload/download.
// currentPath is the file currently being transferred; addedBytes is the
// delta since the last call. Mirrors emitByteProgress in ssh-session.ts,
// minus the throttling (callers should wrap this with a ThrottledEmitter if
// they want throttled UI updates).
type ProgressCallback func(currentPath string, addedBytes int64)

// TransferOptions configures Upload/Download.
type TransferOptions struct {
	SkipExisting bool
	OnSkip       func()
	OnComplete   func()
	// Ctx, when canceled, aborts the transfer mid-flight. Mirrors the
	// operationId-based cancellation in ssh-session.ts (registerOperationCancel).
	Ctx context.Context
	// OnProgress is called after each chunk is written.
	OnProgress ProgressCallback
}

// UploadFile stages bytes in a resumable sidecar and publishes only after close.
func UploadFile(client FileSystem, localPath, remotePath string, opts TransferOptions) error {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	unlock, err := lockDestination("remote", remotePath)
	if err != nil {
		return err
	}
	defer unlock()
	if opts.SkipExisting {
		if _, e := client.Lstat(remotePath); e == nil {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return nil
		} else if !os.IsNotExist(e) {
			return e
		}
	}
	local, e := os.Open(localPath)
	if e != nil {
		return e
	}
	defer local.Close()
	info, e := local.Stat()
	if e != nil {
		return e
	}
	part := ToPartPath(remotePath)
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular file: %s", remotePath)
	}
	offset := int64(0)
	flags := os.O_CREATE | os.O_WRONLY
	if p, e := client.Lstat(part); e == nil {
		if !p.Mode().IsRegular() {
			return fmt.Errorf("invalid partial file: %s", part)
		}
		offset = ResolveResumeOffset(p.Size(), true, info.Size())
		if offset > 0 {
			ok, e := matchingPrefix(opts.Ctx, client, part, localPath, offset)
			if e != nil {
				return e
			}
			if !ok {
				offset = 0
			}
		}
	} else if os.IsNotExist(e) {
		flags |= os.O_EXCL
	} else {
		return e
	}
	if offset == 0 {
		flags |= os.O_TRUNC
	}
	remote, e := client.OpenFile(part, flags)
	if e != nil {
		return e
	}
	defer remote.Close()
	if _, e = local.Seek(offset, io.SeekStart); e != nil {
		return e
	}
	if _, e = remote.Seek(offset, io.SeekStart); e != nil {
		return e
	}
	if offset > 0 && opts.OnProgress != nil {
		opts.OnProgress(remotePath, offset)
	}
	if e = copyWithProgress(opts.Ctx, remote, local, remotePath, opts.OnProgress); e != nil {
		return e
	}
	if e = remote.Close(); e != nil {
		return e
	}
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if now, e := os.Stat(localPath); e != nil {
		return e
	} else if now.Size() != info.Size() || !now.ModTime().Equal(info.ModTime()) {
		return fmt.Errorf("source changed during transfer: %s", remotePath)
	}
	if staged, e := client.Lstat(part); e != nil {
		return e
	} else if !staged.Mode().IsRegular() || staged.Size() != info.Size() {
		return fmt.Errorf("incomplete transfer: %s", remotePath)
	}
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if opts.SkipExisting {
		// A second client may have created the destination during the copy.
		// Standard SFTP rename refuses an existing target, unlike posix-rename.
		if _, err := client.Lstat(remotePath); err == nil {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return client.Remove(part)
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := client.Rename(part, remotePath); err != nil {
			return err
		}
	} else if err := PublishFile(client, part, remotePath); err != nil {
		return err
	}
	if opts.OnComplete != nil {
		opts.OnComplete()
	}
	return nil
}

func DownloadFile(client FileSystem, remotePath, localPath string, opts TransferOptions) error {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	unlock, err := lockDestination("local", filepath.Clean(localPath))
	if err != nil {
		return err
	}
	defer unlock()
	if opts.SkipExisting {
		if _, e := os.Lstat(localPath); e == nil {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return nil
		} else if !os.IsNotExist(e) {
			return e
		}
	}
	remote, e := client.Open(remotePath)
	if e != nil {
		return e
	}
	defer remote.Close()
	info, e := remote.Stat()
	if e != nil {
		return e
	}
	if e = os.MkdirAll(filepath.Dir(localPath), 0o755); e != nil {
		return e
	}
	part := ToPartPath(localPath)
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular file: %s", remotePath)
	}
	offset := int64(0)
	flags := os.O_CREATE | os.O_WRONLY
	if p, e := os.Lstat(part); e == nil {
		if !p.Mode().IsRegular() {
			return fmt.Errorf("invalid partial file: %s", part)
		}
		offset = ResolveResumeOffset(p.Size(), true, info.Size())
		if offset > 0 {
			ok, e := matchingPrefix(opts.Ctx, client, remotePath, part, offset)
			if e != nil {
				return e
			}
			if !ok {
				offset = 0
			}
		}
	} else if os.IsNotExist(e) {
		flags |= os.O_EXCL
	} else {
		return e
	}
	if offset == 0 {
		flags |= os.O_TRUNC
	}
	local, e := os.OpenFile(part, flags, 0o600)
	if e != nil {
		return e
	}
	defer local.Close()
	if _, e = remote.Seek(offset, io.SeekStart); e != nil {
		return e
	}
	if _, e = local.Seek(offset, io.SeekStart); e != nil {
		return e
	}
	if offset > 0 && opts.OnProgress != nil {
		opts.OnProgress(remotePath, offset)
	}
	if e = copyWithProgress(opts.Ctx, local, remote, remotePath, opts.OnProgress); e != nil {
		return e
	}
	if e = local.Sync(); e != nil {
		return e
	}
	if e = local.Close(); e != nil {
		return e
	}
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if now, e := client.Stat(remotePath); e != nil {
		return e
	} else if now.Size() != info.Size() || !now.ModTime().Equal(info.ModTime()) {
		return fmt.Errorf("source changed during transfer: %s", remotePath)
	}
	if staged, e := os.Lstat(part); e != nil {
		return e
	} else if !staged.Mode().IsRegular() || staged.Size() != info.Size() {
		return fmt.Errorf("incomplete transfer: %s", remotePath)
	}
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if opts.SkipExisting {
		if err := localfile.PublishExclusive(part, localPath); errors.Is(err, os.ErrExist) {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return os.Remove(part)
		} else if err != nil {
			return err
		}
	} else if err := os.Rename(part, localPath); err != nil {
		return err
	}
	if opts.OnComplete != nil {
		opts.OnComplete()
	}
	return nil
}

// Compare every retained byte, even when source size and timestamp appear unchanged.
// Use separate handles since the shell fallback cannot seek after starting a read.
func matchingPrefix(ctx context.Context, c FileSystem, remote, local string, size int64) (bool, error) {
	r, err := c.Open(remote)
	if err != nil {
		return false, err
	}
	defer r.Close()
	l, err := os.Open(local)
	if err != nil {
		return false, err
	}
	defer l.Close()
	a, b := make([]byte, 128<<10), make([]byte, 128<<10)
	for size > 0 {
		if ctx != nil && ctx.Err() != nil {
			return false, canceledError{}
		}
		n := min(size, int64(len(a)))
		if _, err = io.ReadFull(l, a[:n]); err != nil {
			return false, err
		}
		if _, err = io.ReadFull(r, b[:n]); err != nil {
			return false, err
		}
		if !bytes.Equal(a[:n], b[:n]) {
			return false, nil
		}
		size -= n
	}
	return true, nil
}

// canceledError is returned by copyWithProgress when opts.Ctx is canceled
// mid-transfer. Mirrors TransferCanceledError in ssh-session.ts.
type canceledError struct{}

func (canceledError) Error() string { return "Transfer canceled" }

// IsCanceled reports whether err is (or wraps) a transfer-canceled error.
func IsCanceled(err error) bool {
	_, ok := err.(canceledError)
	return ok
}

func copyWithProgress(ctx context.Context, dst io.Writer, src io.Reader, currentPath string, onProgress ProgressCallback) error {
	buf := make([]byte, 256*1024)
	for {
		if ctx != nil {
			select {
			case <-ctx.Done():
				return canceledError{}
			default:
			}
		}

		n, readErr := src.Read(buf)
		if n > 0 {
			if wrote, writeErr := dst.Write(buf[:n]); writeErr != nil {
				return writeErr
			} else if wrote != n {
				return io.ErrShortWrite
			}
			if onProgress != nil {
				onProgress(currentPath, int64(n))
			}
		}
		if readErr == io.EOF {
			return nil
		}
		if readErr != nil {
			return readErr
		}
	}
}
