package localfile

import (
	"errors"

	"golang.org/x/sys/unix"
)

func renameExclusive(src, dst string) error {
	err := unix.Renameat2(unix.AT_FDCWD, src, unix.AT_FDCWD, dst, unix.RENAME_NOREPLACE)
	if err == unix.ENOSYS || err == unix.EINVAL || err == unix.EOPNOTSUPP {
		return errors.ErrUnsupported
	}
	return err
}
