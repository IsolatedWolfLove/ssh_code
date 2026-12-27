package app

import (
	"context"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	fs "github.com/IsolatedWolfLove/ssh-studio-server/internal/sftp"
)

type transferTotals struct {
	conflicts []FileConflictItem
	items     int
	bytes     int64
	skip      bool
}

func (t *transferTotals) count(size int64, exists bool) {
	t.items++
	if !exists || !t.skip {
		t.bytes += size
	}
}

func uploadConflicts(ctx context.Context, c fs.FileSystem, local, remote string, out *transferTotals) error {
	return planUpload(ctx, c, local, remote, true, out)
}

// Once a destination directory is absent, none of its children can conflict.
// Count the remaining source tree locally without an SSH request per child.
func planUpload(ctx context.Context, c fs.FileSystem, local, remote string, checkTarget bool, out *transferTotals) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	info, e := os.Lstat(local)
	if e != nil {
		return e
	}
	var target os.FileInfo
	if checkTarget {
		target, e = c.Lstat(remote)
		if e != nil && !os.IsNotExist(e) {
			return e
		}
	}
	exists := target != nil
	if !info.IsDir() && !info.Mode().IsRegular() {
		return fmt.Errorf("cannot transfer a link or special file: %s", remote)
	}
	if !info.IsDir() {
		out.count(info.Size(), exists)
	}
	if exists && (!info.IsDir() || !target.IsDir()) {
		if info.IsDir() {
			out.count(0, true)
		}
		kind := "file"
		if target.IsDir() {
			kind = "directory"
		}
		out.conflicts = append(out.conflicts, FileConflictItem{remote, kind})
		return nil
	}
	if !info.IsDir() {
		return nil
	}
	entries, e := os.ReadDir(local)
	if e != nil {
		return e
	}
	for _, v := range entries {
		if e = planUpload(ctx, c, filepath.Join(local, v.Name()), path.Join(remote, v.Name()), exists, out); e != nil {
			return e
		}
	}
	return nil
}

func downloadConflicts(ctx context.Context, c fs.FileSystem, remote, local string, out *transferTotals) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	info, e := c.Lstat(remote)
	if e != nil {
		return e
	}
	return planDownload(ctx, c, remote, local, info, out)
}

// Use directory metadata already returned by ReadDir to avoid a second stat
// round trip for every remote file. The transfer rechecks the source on open.
func planDownload(ctx context.Context, c fs.FileSystem, remote, local string, info os.FileInfo, out *transferTotals) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	target, e := os.Lstat(local)
	exists := e == nil
	if e != nil && !os.IsNotExist(e) {
		return e
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return fmt.Errorf("cannot transfer a link or special file: %s", remote)
	}
	if !info.IsDir() {
		out.count(info.Size(), exists)
	}
	if exists && (!info.IsDir() || !target.IsDir()) {
		if info.IsDir() {
			out.count(0, true)
		}
		kind := "file"
		if target.IsDir() {
			kind = "directory"
		}
		out.conflicts = append(out.conflicts, FileConflictItem{local, kind})
		return nil
	}
	if !info.IsDir() {
		return nil
	}
	entries, e := c.ReadDir(remote)
	if e != nil {
		return e
	}
	for _, v := range entries {
		if v.Name() == "" || v.Name() == "." || v.Name() == ".." || filepath.Base(v.Name()) != v.Name() || strings.ContainsAny(v.Name(), "/\\") {
			return fmt.Errorf("invalid remote entry name: %q", v.Name())
		}
		if fs.IsPartPath(v.Name()) {
			continue
		}
		if e = planDownload(ctx, c, path.Join(remote, v.Name()), filepath.Join(local, v.Name()), v, out); e != nil {
			return e
		}
	}
	return nil
}
