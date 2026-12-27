// Package localfile publishes a completed download in its destination directory.
package localfile

import (
	"errors"
	"os"
)

// PublishExclusive moves a completed temporary file without replacing a file
// created during the download. A failed move leaves the source for the caller.
func PublishExclusive(src, dst string) error {
	err := renameExclusive(src, dst)
	if errors.Is(err, errors.ErrUnsupported) {
		// On older systems link and unlink provide the same no-clobber guarantee.
		if err := os.Link(src, dst); err != nil {
			return err
		}
		return os.Remove(src)
	}
	if err != nil {
		return &os.LinkError{Op: "rename", Old: src, New: dst, Err: err}
	}
	return nil
}
