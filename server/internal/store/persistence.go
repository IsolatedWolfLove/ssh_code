package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

// A separate, stable lock file survives atomic replacements of the data file.
// Closing the handle releases the OS lock, including after a process crash.
func (s *Store) acquire() (func(), error) {
	s.mu.Lock()
	file, err := os.OpenFile(s.filePath+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err == nil {
		err = lockFile(file)
	}
	if err != nil {
		if file != nil {
			file.Close()
		}
		s.mu.Unlock()
		return nil, fmt.Errorf("cannot lock saved connections: %w", err)
	}
	return func() { file.Close(); s.mu.Unlock() }, nil
}

func (s *Store) readDataLocked() (dataFile, error) {
	raw, err := os.ReadFile(s.filePath)
	if os.IsNotExist(err) {
		return dataFile{Version: storedFileVersion, Connections: []StoredConnection{}}, nil
	}
	if err != nil {
		return dataFile{}, err
	}
	var parsed dataFile
	if err = json.Unmarshal(raw, &parsed); err != nil || parsed.Version != storedFileVersion || parsed.Connections == nil {
		return dataFile{}, fmt.Errorf("invalid saved connections file %s. Original preserved. Check %s.bak before restoring", s.filePath, s.filePath)
	}
	return parsed, nil
}

func (s *Store) writeDataLocked(data dataFile) error {
	data.Version = storedFileVersion
	raw, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	if previous, err := os.ReadFile(s.filePath); err == nil {
		// All updates first pass readDataLocked under the same inter-process lock.
		if err = atomicWrite(s.filePath+".bak", previous); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	return atomicWrite(s.filePath, raw)
}

func atomicWrite(name string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(name), ".store-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), name)
}
