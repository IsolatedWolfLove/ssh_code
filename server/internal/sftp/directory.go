package sftp

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// UploadDirectory recursively uploads localDir's contents into remoteDir,
// creating remote subdirectories as needed. Mirrors uploadLocalDirectory in
// ssh-session.ts (conflict handling is left to the caller, same as there).
func UploadDirectory(client FileSystem, localDir, remoteDir string, opts TransferOptions) error {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if info, e := client.Lstat(remoteDir); e == nil && !info.IsDir() {
		if opts.SkipExisting {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return nil
		}
		return fmt.Errorf("cannot replace file with folder: %s", remoteDir)
	}

	if err := client.MkdirAll(remoteDir); err != nil {
		return err
	}

	entries, err := os.ReadDir(localDir)
	if err != nil {
		return err
	}

	for _, entry := range entries {
		localChild := filepath.Join(localDir, entry.Name())
		remoteChild := path.Join(remoteDir, entry.Name())
		if entry.IsDir() {
			if err := UploadDirectory(client, localChild, remoteChild, opts); err != nil {
				return err
			}
			continue
		}
		if err := UploadFile(client, localChild, remoteChild, opts); err != nil {
			return err
		}
	}

	return nil
}

// DownloadDirectory recursively downloads remoteDir's contents into
// localDir. Mirrors downloadDirectory in ssh-session.ts.
func DownloadDirectory(client FileSystem, remoteDir, localDir string, opts TransferOptions) error {
	if opts.Ctx != nil && opts.Ctx.Err() != nil {
		return canceledError{}
	}
	if info, e := os.Lstat(localDir); e == nil && !info.IsDir() {
		if opts.SkipExisting {
			if opts.OnSkip != nil {
				opts.OnSkip()
			}
			return nil
		}
		return fmt.Errorf("cannot replace file with folder: %s", localDir)
	}

	if err := os.MkdirAll(localDir, 0o755); err != nil {
		return err
	}

	entries, err := ReadDir(client, remoteDir)
	if err != nil {
		return err
	}

	for _, entry := range entries {
		if entry.Name == "" || entry.Name == "." || entry.Name == ".." || filepath.Base(entry.Name) != entry.Name || strings.ContainsAny(entry.Name, "/\\") {
			return fmt.Errorf("invalid remote entry name: %q", entry.Name)
		}
		localChild := filepath.Join(localDir, entry.Name)
		if entry.Kind == KindDirectory {
			if err := DownloadDirectory(client, entry.Path, localChild, opts); err != nil {
				return err
			}
			continue
		}
		if err := DownloadFile(client, entry.Path, localChild, opts); err != nil {
			return err
		}
	}

	return nil
}

// CountLocalItems mirrors countLocalItems in ssh-session.ts: counts files
// (not directories) under each of localPaths, recursively.
func CountLocalItems(localPaths []string) (int, error) {
	total := 0
	for _, p := range localPaths {
		info, err := os.Stat(p)
		if err != nil {
			return total, err
		}
		if !info.IsDir() {
			total++
			continue
		}
		err = filepath.WalkDir(p, func(_ string, d os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !d.IsDir() {
				total++
			}
			return nil
		})
		if err != nil {
			return total, err
		}
	}
	return total, nil
}

// CountLocalBytes mirrors countLocalBytes in ssh-session.ts: sums file sizes
// under each of localPaths, recursively.
func CountLocalBytes(localPaths []string) (int64, error) {
	var total int64
	for _, p := range localPaths {
		info, err := os.Stat(p)
		if err != nil {
			return total, err
		}
		if !info.IsDir() {
			total += info.Size()
			continue
		}
		err = filepath.WalkDir(p, func(_ string, d os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !d.IsDir() {
				if fi, statErr := d.Info(); statErr == nil {
					total += fi.Size()
				}
			}
			return nil
		})
		if err != nil {
			return total, err
		}
	}
	return total, nil
}
