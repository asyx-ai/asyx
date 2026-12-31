//go:build !windows

package main

import (
	"os"
	"testing"
)

// What the shared tests ask of the system they run on (system_windows_test.go has Windows' own).

// onlyMine: the file is there and this user alone can read it.
func onlyMine(t *testing.T, file string) {
	t.Helper()
	info, err := os.Stat(file)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("reference file: %v %v", info, err)
	}
}

func linkFolder(t *testing.T, to, link string) {
	t.Helper()
	if err := os.Symlink(to, link); err != nil {
		t.Fatal(err)
	}
}

// saysHere gives a sentence of the Mac's as this system's helper says it.
func saysHere(mac string) string { return mac }
