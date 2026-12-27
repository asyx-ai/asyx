//go:build unix

package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// Every other file there is a pipe that nobody writes to: whoever reads one waits for good.
func TestOnlyTheCodeIsReadThere(t *testing.T) {
	_, who, dir := brokerFor(t, "agent", `"no folder"`)
	place := removedPlace(dir, who.ID)
	if err := errors.Join(os.MkdirAll(place, 0o700), os.WriteFile(filepath.Join(place, "removed.json"), []byte(`{"code":"app_removed"}`), 0o600)); err != nil {
		t.Fatal(err)
	}
	for name := range who.Files {
		if err := syscall.Mkfifo(filepath.Join(place, name), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		given, err := (&Client{Home: dir}).AgentToken(context.Background(), who.ID)
		isRemoved(t, given, err, "app_removed")
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("another file of the removed place is read")
	}
}
