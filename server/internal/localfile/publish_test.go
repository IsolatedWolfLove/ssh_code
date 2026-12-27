package localfile

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestPublishExclusive(t *testing.T) {
	d := t.TempDir()
	dst := filepath.Join(d, "target")
	part := filepath.Join(d, "part")
	for index, content := range []string{"first", "second"} {
		if err := os.WriteFile(part, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		err := PublishExclusive(part, dst)
		if index == 0 && err != nil {
			t.Fatal(err)
		}
		if index == 1 && !errors.Is(err, os.ErrExist) {
			t.Fatalf("expected conflict, got %v", err)
		}
		got, err := os.ReadFile(dst)
		if err != nil || string(got) != "first" {
			t.Fatalf("destination: %q, %v", got, err)
		}
	}
	if got, err := os.ReadFile(part); err != nil || string(got) != "second" {
		t.Fatalf("partial: %q, %v", got, err)
	}
}
