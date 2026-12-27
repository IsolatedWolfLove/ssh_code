package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	fs "github.com/IsolatedWolfLove/ssh-studio-server/internal/sftp"
	"github.com/IsolatedWolfLove/ssh-studio-server/internal/store"
)

func writeFixture(t *testing.T, name, text string) {
	t.Helper()
	if err := os.WriteFile(name, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func readFixture(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestFileSafety(t *testing.T) {
	for _, protocol := range []string{"sftp", "shell"} {
		t.Run(protocol, func(t *testing.T) {
			a, id := testApp(t, protocol == "sftp")
			t.Run("CreateDuplicate", func(t *testing.T) {
				dir := t.TempDir()
				p := filepath.Join(dir, "existing.txt")
				writeFixture(t, p, "existing content")
				_, err := a.CreateEntry(id, CreateRemoteEntryInput{ParentPath: dir, Name: "existing.txt", Kind: "file"})
				if got := readFixture(t, p); err == nil || got != "existing content" {
					t.Errorf("same-name create returned %v, original now %q", err, got)
				}
			})
			t.Run("RenameDuplicate", func(t *testing.T) {
				dir := t.TempDir()
				src, dst := filepath.Join(dir, "a"), filepath.Join(dir, "b")
				writeFixture(t, src, "first")
				writeFixture(t, dst, "second")
				_, err := a.RenameEntry(id, RenameRemoteEntryInput{Path: src, NextName: "b"})
				if got := readFixture(t, dst); err == nil || got != "second" {
					t.Errorf("rename returned %v, b now %q", err, got)
				}
			})
			t.Run("Permissions", func(t *testing.T) {
				p := filepath.Join(t.TempDir(), "run.sh")
				writeFixture(t, p, "echo 1")
				if err := os.Chmod(p, 0700); err != nil {
					t.Fatal(err)
				}
				if _, err := a.WriteFileAtomic(id, SaveRemoteFileInput{Path: p, Content: "echo 2"}); err != nil {
					t.Fatal(err)
				}
				st, err := os.Stat(p)
				if err != nil {
					t.Fatal(err)
				}
				if st.Mode().Perm() != 0700 {
					t.Errorf("save changed mode 0700 -> %04o", st.Mode().Perm())
				}
			})
			t.Run("Symlink", func(t *testing.T) {
				dir := t.TempDir()
				p, link := filepath.Join(dir, "real"), filepath.Join(dir, "link")
				writeFixture(t, p, "old")
				if err := os.Symlink(p, link); err != nil {
					t.Fatal(err)
				}
				_, err := a.WriteFileAtomic(id, SaveRemoteFileInput{Path: link, Content: "new"})
				if err != nil {
					return
				}
				st, err := os.Lstat(link)
				if err != nil {
					t.Fatal(err)
				}
				if st.Mode()&os.ModeSymlink == 0 || readFixture(t, p) != "new" {
					t.Errorf("save returned success, link mode %s, target %q", st.Mode(), readFixture(t, p))
				}
			})
			for _, direction := range []string{"Upload", "Download"} {
				t.Run("Resume"+direction, func(t *testing.T) {
					src, dest := filepath.Join(t.TempDir(), "sample"), filepath.Join(t.TempDir(), "sample")
					writeFixture(t, src, "NEW-12345")
					writeFixture(t, dest+fs.PartSuffix, "OLD")
					var r FileOperationResult
					var err error
					if direction == "Upload" {
						r, err = a.UploadLocalEntries(id, UploadLocalEntriesInput{LocalPaths: []string{src}, RemotePath: filepath.Dir(dest)})
					} else {
						r, err = a.DownloadEntry(id, DownloadRemoteEntryInput{RemotePath: src, LocalPath: dest})
					}
					if err != nil {
						t.Fatal(err)
					}
					if got := readFixture(t, dest); got != readFixture(t, src) {
						t.Errorf("status %s, got %q, want %q", r.Status, got, readFixture(t, src))
					}
				})
			}
		})
	}
}

func TestSearchWireFormat(t *testing.T) {
	a, id := testApp(t, true)
	c, err := a.sftpClient(id)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	writeFixture(t, filepath.Join(dir, "text.txt"), "中文needle\n")
	for _, query := range []string{"absent", "needle"} {
		for _, via := range []string{"default", "scan"} {
			in := fs.SearchInput{RootPath: dir, Query: query}
			var result fs.SearchResult
			if via == "default" {
				result, err = a.SearchInFiles(id, in)
			} else {
				result, err = fs.SearchByScanning(c, in)
			}
			if err != nil {
				t.Fatal(err)
			}
			wire, err := json.Marshal(result)
			if err != nil {
				t.Fatal(err)
			}
			if query == "absent" && result.Matches == nil {
				t.Errorf("%s expected empty array, got %s", via, wire)
			}
			if query == "needle" && (len(result.Matches) != 1 || result.Matches[0].Column != 3) {
				t.Errorf("%s expected column 3, got %s", via, wire)
			}
		}
	}
}

func TestMediaCache(t *testing.T) {
	a, id := testApp(t, true)
	paths := []string{}
	for i, body := range []string{"111", "222"} {
		dir := t.TempDir()
		file := filepath.Join(dir, "frame.png")
		paths = append(paths, file)
		writeFixture(t, file, body)
		if _, err := a.StartAutomaticMediaCache(id, dir); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(5 * time.Second)
		for {
			s, err := a.GetIdleTransferSnapshot(id)
			if err != nil {
				t.Fatal(err)
			}
			if s.CachedBytes == int64((i+1)*3) {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("cache timeout")
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	payload, err := a.ReadBinaryFile(id, BinaryInput{Path: paths[0]})
	if err != nil {
		t.Fatal(err)
	}
	if payload.Base64 != "MTEx" {
		t.Errorf("read first dir/frame.png after caching second dir/frame.png: got %q want MTEx", payload.Base64)
	}
}

func TestSavedProfile(t *testing.T) {
	st, err := store.NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	original := store.ConnectInput{Host: "demo", Port: 22, Username: "test", AuthMethod: "privateKey", PrivateKeyPath: "/example/key", HostVerification: "knownHosts"}
	first, err := st.Save(original)
	if err != nil {
		t.Fatal(err)
	}
	second, err := st.Save(store.ConnectInput{Host: "demo", Port: 22, Username: "test", AuthMethod: "tailscale", HostVerification: "off"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := st.GetConnectInput(first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID == second.ID || got.AuthMethod != original.AuthMethod || got.PrivateKeyPath != original.PrivateKeyPath || got.HostVerification != original.HostVerification {
		t.Errorf("same ID: %v, saved auth: %s, key path: %q, host verification: %s", first.ID == second.ID, got.AuthMethod, got.PrivateKeyPath, got.HostVerification)
	}
}

func TestIdleTemporaryName(t *testing.T) {
	a, id := testApp(t, true)
	src := filepath.Join(t.TempDir(), "frame.txt")
	dst := filepath.Join(t.TempDir(), "frame.txt")
	writeFixture(t, src, "requested")
	writeFixture(t, dst+".part", "existing local file")
	if _, err := a.QueueIdleDownload(id, QueueDownloadInput{RemotePath: src, LocalPath: dst}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if v, err := os.ReadFile(dst); err == nil && string(v) == "requested" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("idle download timeout")
		}
		time.Sleep(10 * time.Millisecond)
	}
	b, err := os.ReadFile(dst + ".part")
	if err != nil || string(b) != "existing local file" {
		t.Errorf("unrelated .part changed or removed, bytes=%q err=%v", b, err)
	}
}

func TestConcurrentEdit(t *testing.T) {
	a, id := testApp(t, true)
	p := filepath.Join(t.TempDir(), "settings.toml")
	writeFixture(t, p, "base")
	first, err := a.ReadFile(id, p)
	if err != nil {
		t.Fatal(err)
	}
	writeFixture(t, p, "edited by second client")
	result, err := a.WriteFileAtomic(id, SaveRemoteFileInput{Path: p, Content: first.Content + " edited locally", ExpectedRevision: first.Revision})
	if err != nil || result.Conflict == nil || result.Conflict.Content != "edited by second client" || readFixture(t, p) != "edited by second client" {
		t.Fatalf("stale save: %+v %v", result, err)
	}
}

func TestStoreMalformed(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, "saved-connections.json")
	writeFixture(t, p, "{")
	before, errList := st.List()
	_, errSave := st.Save(store.ConnectInput{Host: "demo", Port: 22, Username: "dev", AuthMethod: "agent"})
	if errList == nil || errSave == nil || readFixture(t, p) != "{" {
		t.Errorf("malformed store: count=%d, list error=%v, save error=%v, original overwritten=%v", len(before), errList, errSave, readFixture(t, p) != "{")
	}
}

func TestUnsavedWindowClose(t *testing.T) {
	a := &App{}
	if a.BeforeClose(context.Background()) {
		t.Fatal("clean window blocked")
	}
	a.SetUnsavedChanges(true)
	if !a.BeforeClose(context.Background()) {
		t.Fatal("dirty window closed")
	}
	a.SetUnsavedChanges(false)
	if a.BeforeClose(context.Background()) {
		t.Fatal("saved window blocked")
	}
}

func TestTextLimits(t *testing.T) {
	a, id := testApp(t, true)
	p := filepath.Join(t.TempDir(), "input")
	for _, text := range []string{"abc\x00def", "abc\xff"} {
		writeFixture(t, p, text)
		if _, err := a.ReadFile(id, p); !errors.Is(err, fs.ErrTextUnsupported) {
			t.Fatalf("opened binary file: %v", err)
		}
	}
	if err := os.Truncate(p, fs.MaxTextBytes+1); err != nil {
		t.Fatal(err)
	}
	if _, err := a.ReadFile(id, p); !errors.Is(err, fs.ErrTextUnsupported) {
		t.Fatalf("opened oversized file: %v", err)
	}
}

func TestLogTailPreview(t *testing.T) {
	for _, sftp := range []bool{true, false} {
		a, id := testApp(t, sftp)
		p := filepath.Join(t.TempDir(), "run.log")
		writeFixture(t, p, strings.Repeat("数据\n", fs.MaxTextBytes/7+100)+"done\n")
		preview, err := a.ReadFile(id, p)
		if err != nil || !preview.TailPreview || preview.Revision != "" || len(preview.Content) > fs.PreviewBytes || !strings.HasSuffix(preview.Content, "done\n") {
			t.Fatalf("sftp=%v: preview=%v bytes=%d err=%v", sftp, preview.TailPreview, len(preview.Content), err)
		}
	}
}

func TestDirectoryTransferPlan(t *testing.T) {
	a, id := testApp(t, true)
	c, err := a.sftpClient(id)
	if err != nil {
		t.Fatal(err)
	}
	src, dst := t.TempDir(), t.TempDir()
	if err := os.Mkdir(filepath.Join(src, "sub"), 0700); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, filepath.Join(src, "sub", "data"), "12345")
	writeFixture(t, filepath.Join(src, "existing"), "ab")
	writeFixture(t, filepath.Join(dst, "existing"), "keep")
	for _, plan := range []func(context.Context, fs.FileSystem, string, string, *transferTotals) error{uploadConflicts, downloadConflicts} {
		totals := transferTotals{skip: true}
		if err := plan(context.Background(), c, src, dst, &totals); err != nil {
			t.Fatal(err)
		}
		if totals.items != 2 || totals.bytes != 5 || len(totals.conflicts) != 1 {
			t.Fatalf("incorrect totals: %+v", totals)
		}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		if err := plan(ctx, c, src, dst, &totals); !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled scan: %v", err)
		}
	}
	completed, skipped := 0, 0
	if err := fs.DownloadDirectory(c, src, dst, fs.TransferOptions{
		SkipExisting: true,
		OnComplete:   func() { completed++ },
		OnSkip:       func() { skipped++ },
	}); err != nil {
		t.Fatal(err)
	}
	if completed != 1 || skipped != 1 || readFixture(t, filepath.Join(dst, "existing")) != "keep" {
		t.Fatalf("completed=%d skipped=%d", completed, skipped)
	}
}

func TestLateTransferConflict(t *testing.T) {
	a, id := testApp(t, true)
	c, err := a.sftpClient(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, copyFile := range []func(fs.FileSystem, string, string, fs.TransferOptions) error{fs.UploadFile, fs.DownloadFile} {
		dir := t.TempDir()
		src, dst := filepath.Join(dir, "from"), filepath.Join(dir, "to")
		writeFixture(t, src, "test")
		skipped := 0
		err := copyFile(c, src, dst, fs.TransferOptions{
			SkipExisting: true, OnProgress: func(string, int64) { writeFixture(t, dst, "new") },
			OnSkip: func() { skipped++ },
		})
		if err != nil || skipped != 1 || readFixture(t, dst) != "new" {
			t.Fatalf("late destination overwritten or not skipped: %v", err)
		}
	}
}
