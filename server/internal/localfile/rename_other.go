//go:build !linux && !darwin && !windows

package localfile

import "errors"

func renameExclusive(src, dst string) error {
	return errors.ErrUnsupported
}
