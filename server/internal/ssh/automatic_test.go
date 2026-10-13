package ssh

import (
	"bytes"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// Simulate Tailscale's none/check authentication without an external tailnet.
func TestAutomaticAuthTailscale(t *testing.T) {
	for _, check := range []bool{false, true} {
		t.Run(fmt.Sprint(check), func(t *testing.T) {
			t.Setenv("SSH_AUTH_SOCK", "")
			message := ""
			config, err := buildClientConfig(ConnectInput{
				Username: "alice", AuthMethod: AuthAuto,
				OnAuthMessage: func(value string) { message = value },
			})
			if err != nil {
				t.Fatal(err)
			}
			server := &ssh.ServerConfig{NoClientAuth: !check}
			if check {
				server.KeyboardInteractiveCallback = func(_ ssh.ConnMetadata, challenge ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
					answers, err := challenge("alice", "Visit https://login.tailscale.com/a/test", []string{"Continue"}, []bool{false})
					if err != nil || len(answers) != 1 || answers[0] != "" {
						return nil, fmt.Errorf("unexpected answers: %v, %v", answers, err)
					}
					return nil, nil
				}
			}
			runAuthHandshake(t, config, server)
			if check && !strings.Contains(message, "https://login.tailscale.com/a/test") {
				t.Fatalf("verification URL not forwarded: %q", message)
			}
		})
	}
}

func TestDefaultIdentitiesTryLaterKey(t *testing.T) {
	homeDirectory := t.TempDir()
	if err := os.MkdirAll(filepath.Join(homeDirectory, ".ssh"), 0700); err != nil {
		t.Fatal(err)
	}
	_, rejected, err := generateTestEd25519Key()
	if err != nil {
		t.Fatal(err)
	}
	accepted, private, err := generateTestEd25519Key()
	if err != nil {
		t.Fatal(err)
	}
	for name, key := range map[string][]byte{"id_rsa": rejected, "id_ecdsa": []byte("invalid"), "id_ed25519": private} {
		if err := os.WriteFile(filepath.Join(homeDirectory, ".ssh", name), key, 0600); err != nil {
			t.Fatal(err)
		}
	}
	signers := defaultIdentitySigners(homeDirectory)
	if len(signers) != 2 {
		t.Fatalf("expected two valid identities, got %d", len(signers))
	}
	config := &ssh.ClientConfig{User: "alice", HostKeyCallback: ssh.InsecureIgnoreHostKey(), Auth: []ssh.AuthMethod{ssh.PublicKeys(signers...)}, Timeout: 3 * time.Second}
	rejectedAttempts := 0
	server := &ssh.ServerConfig{PublicKeyCallback: func(_ ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
		if bytes.Equal(key.Marshal(), accepted.Marshal()) {
			return nil, nil
		}
		rejectedAttempts++
		return nil, errors.New("not authorized")
	}}
	runAuthHandshake(t, config, server)
	if rejectedAttempts == 0 {
		t.Fatal("did not try the earlier rejected key")
	}
}

func runAuthHandshake(t *testing.T, clientConfig *ssh.ClientConfig, serverConfig *ssh.ServerConfig) {
	t.Helper()
	_, hostKey, err := generateTestEd25519Key()
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.ParsePrivateKey(hostKey)
	if err != nil {
		t.Fatal(err)
	}
	serverConfig.AddHostKey(signer)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	done := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			done <- err
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(5 * time.Second))
		server, _, _, err := ssh.NewServerConn(conn, serverConfig)
		if server != nil {
			defer server.Close()
		}
		done <- err
	}()
	client, err := ssh.Dial("tcp", listener.Addr().String(), clientConfig)
	if err != nil {
		t.Fatal(err)
	}
	client.Close()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
