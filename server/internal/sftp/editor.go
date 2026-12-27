package sftp

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"
	"sync"
	"unicode/utf8"
)

const MaxTextBytes = 8 << 20
const PreviewBytes = 128 << 10

var ErrTextUnsupported = errors.New("not editable: binary, invalid UTF-8 or larger than 8 MiB. Download the file to view it")
var destinations sync.Map

// Prevent two operations in one process from writing the same staging path.
func lockDestination(scope, name string) (func(), error) {
	key := [2]string{scope, path.Clean(name)}
	if _, busy := destinations.LoadOrStore(key, true); busy {
		return nil, fmt.Errorf("a write to %s is already running", name)
	}
	return func() { destinations.Delete(key) }, nil
}

func TextRevision(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

func ReadFile(client FileSystem, remotePath string) (string, error) {
	info, err := client.Stat(remotePath)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() > MaxTextBytes {
		return "", ErrTextUnsupported
	}
	f, err := client.Open(remotePath)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxTextBytes+1))
	if err != nil {
		return "", err
	}
	text := string(data)
	if len(data) > MaxTextBytes || strings.IndexByte(text, 0) >= 0 || !utf8.ValidString(text) {
		return "", ErrTextUnsupported
	}
	return text, nil
}

// ReadLogTail limits both the remote read and the renderer payload. It never
// returns a revision, so the preview is not a candidate for editor writes.
func ReadLogTail(client FileSystem, remotePath string) (string, error) {
	switch strings.ToLower(path.Ext(remotePath)) {
	case ".log", ".txt", ".out", ".err", ".jsonl":
	default:
		return "", ErrTextUnsupported
	}
	info, err := client.Stat(remotePath)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Size() <= MaxTextBytes {
		return "", ErrTextUnsupported
	}
	file, err := client.Open(remotePath)
	if err != nil {
		return "", err
	}
	defer file.Close()
	if _, err = file.Seek(info.Size()-PreviewBytes, io.SeekStart); err != nil {
		return "", err
	}
	data, err := io.ReadAll(io.LimitReader(file, PreviewBytes))
	if err != nil {
		return "", err
	}
	// A byte seek may land inside a UTF-8 code point at the start of the window.
	for i := 0; i < utf8.UTFMax-1 && len(data) > 0 && !utf8.RuneStart(data[0]); i++ {
		data = data[1:]
	}
	text := string(data)
	if strings.IndexByte(text, 0) >= 0 || !utf8.ValidString(text) {
		return "", ErrTextUnsupported
	}
	return text, nil
}

func buildTemporaryPath(remotePath string) string {
	var id [16]byte
	rand.Read(id[:])
	return path.Join(path.Dir(remotePath), ".sshstudio-"+hex.EncodeToString(id[:])+".tmp")
}

func WriteFileAtomic(client FileSystem, remotePath, content string) error {
	_, err := SaveText(client, remotePath, content, "")
	return err
}

// SaveText returns the current contents on a revision conflict, without publishing.
// Check as close to the rename as possible, including on a reconnect.
func SaveText(client FileSystem, remotePath, content, expected string) (conflict *string, err error) {
	if len(content) > MaxTextBytes || strings.IndexByte(content, 0) >= 0 || !utf8.ValidString(content) {
		return nil, ErrTextUnsupported
	}
	unlock, err := lockDestination("remote", remotePath)
	if err != nil {
		return nil, err
	}
	defer unlock()
	info, err := client.Lstat(remotePath)
	if err != nil && (!os.IsNotExist(err) || expected != "") {
		return nil, err
	}
	if info != nil && !info.Mode().IsRegular() {
		return nil, fmt.Errorf("cannot save a symbolic link or special file. Open its target directly: %s", remotePath)
	}
	tmp := buildTemporaryPath(remotePath)
	f, err := client.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY)
	if err != nil {
		return nil, err
	}
	published := false
	defer func() {
		if !published {
			_ = client.Remove(tmp)
		}
	}()
	// Never expose private text under the remote server's default mode.
	if err = client.Chmod(tmp, 0600); err != nil {
		f.Close()
		return nil, err
	}
	n, err := io.WriteString(f, content)
	if err == nil && n != len(content) {
		err = io.ErrShortWrite
	}
	if err != nil {
		f.Close()
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	if expected != "" {
		current, e := ReadFile(client, remotePath)
		if e != nil {
			return nil, e
		}
		if TextRevision(current) != expected {
			return &current, nil
		}
	}
	if info != nil {
		if err = client.Chmod(tmp, info.Mode().Perm()); err != nil {
			return nil, err
		}
	}
	if err = PublishFile(client, tmp, remotePath); err != nil {
		return nil, err
	}
	published = true
	return nil, nil
}
