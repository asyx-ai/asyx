package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// On Windows the module finds the helper of the install script's asyx, asyx-keys.exe, and after it the one that an asyx from
// npm records, in npm's package for Windows and nowhere else.
func TestWindowsHelperPlaces(t *testing.T) {
	t.Setenv("ASYX_KEYS", "")
	t.Setenv("ASYX_KEYS_HELPER", "")
	os.Unsetenv("ASYX_KEYS_HELPER")
	home := t.TempDir()
	local := filepath.Join(home, "AppData", "Local")
	t.Setenv("LOCALAPPDATA", local)
	folder := filepath.Join(home, ".asyx")
	write := func(file, text string) string {
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		return file
	}
	if !usesHelper() || helperPath(home, folder) != "" {
		t.Fatalf("with no helper: %v %q", usesHelper(), helperPath(home, folder))
	}
	record := func(place string) {
		text, _ := json.Marshal(map[string]string{"helper": place})
		write(filepath.Join(folder, helperRecord), string(text))
	}
	for _, chip := range []string{"x64", "arm64"} {
		npm := filepath.Join(home, "AppData", "Roaming", "npm", "node_modules", "@asyx", "keys-win32-"+chip, "libexec", "asyx-keys.exe")
		record(npm)
		if got := helperPath(home, folder); got != npm {
			t.Errorf("the recorded helper: %q", got)
		}
	}
	for _, other := range []string{`C:\x\asyx-keys.exe`, `/x/node_modules/@asyx/keys-darwin-arm64/libexec/asyx-keys`, `C:\x\node_modules\@asyx\keys-win32-x64\libexec\other.exe`, `node_modules\@asyx\keys-win32-x64\libexec\asyx-keys.exe`} {
		record(other)
		if got := helperPath(home, folder); got != "" {
			t.Errorf("a record naming %q is followed: %q", other, got)
		}
	}
	write(filepath.Join(local, "asyx-runtime", "current"), "9.9.9\n")
	installed := write(filepath.Join(local, "asyx-runtime", "versions", "9.9.9", "libexec", "asyx-keys.exe"), "x")
	if got := helperPath(home, folder); got != installed {
		t.Errorf("the install script's helper: %q", got)
	}
	t.Setenv("ASYX_KEYS", "file")
	if usesHelper() {
		t.Error("ASYX_KEYS=file asks the helper")
	}
}

// A helper that answers hello and then nothing does not hold the caller past its time: Windows' pipes know no deadline of their own.
func TestWindowsHelperDeadline(t *testing.T) {
	dir := t.TempDir()
	wrapper := filepath.Join(dir, "helper.cmd")
	if err := os.WriteFile(wrapper, []byte("@echo off\r\necho {\"form\":1,\"id\":1,\"ok\":true,\"forms\":[1]}\r\nping -n 20 127.0.0.1 >nul\r\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ASYX_KEYS_HELPER", wrapper)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	start := time.Now()
	link, err := linkThroughHelper(ctx, dir, &identity{dir: filepath.Join(dir, "agents", "agent_0A1B2C3D4E5F"), endpoint: "x"})
	if link != nil || err != keyTryAgain || time.Since(start) > 10*time.Second {
		t.Fatalf("%v %v after %v", link, err, time.Since(start))
	}
}
