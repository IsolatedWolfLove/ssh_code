package store

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

func TestConcurrentStoresAndBackup(t *testing.T) {
	dir := t.TempDir()
	const clients = 8
	results := make(chan error, clients)
	for i := range clients {
		go func() {
			s, err := NewStore(dir)
			if err == nil {
				_, err = s.Save(ConnectInput{Host: fmt.Sprintf("host-%d", i), Username: "dev", Port: 22, Password: "password"})
			}
			results <- err
		}()
	}
	for range clients {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	s, err := NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	list, err := s.List()
	if err != nil || len(list) != clients {
		t.Fatalf("expected %d saved connections, got %d (%v)", clients, len(list), err)
	}
	raw, err := os.ReadFile(s.filePath + ".bak")
	if err != nil {
		t.Fatal(err)
	}
	var previous dataFile
	if err := json.Unmarshal(raw, &previous); err != nil || len(previous.Connections) != clients-1 {
		t.Fatalf("backup contains %d records (%v)", len(previous.Connections), err)
	}
}
