package ssh

import (
	"context"
	"io"
	"strings"

	fs "github.com/IsolatedWolfLove/ssh-studio-server/internal/sftp"
	gossh "golang.org/x/crypto/ssh"
)

func (s *Session) StreamSearch(ctx context.Context) fs.RunSearch {
	return func(cmd string, consume func(io.Reader) error) (string, int, error) {
		ch, err := s.Client().NewSession()
		if err != nil {
			return "", -1, err
		}
		defer ch.Close()
		stop := context.AfterFunc(ctx, func() { _ = ch.Close() })
		defer stop()
		stdout, err := ch.StdoutPipe()
		if err != nil {
			return "", -1, err
		}
		var stderr strings.Builder
		ch.Stderr = &stderr
		if err = ch.Start(cmd); err != nil {
			return "", -1, err
		}
		if err = consume(stdout); err != nil {
			return "", -1, err
		}
		if err = ch.Wait(); err != nil {
			if exit, ok := err.(*gossh.ExitError); ok {
				return stderr.String(), exit.ExitStatus(), nil
			}
			return "", -1, err
		}
		return stderr.String(), 0, nil
	}
}
