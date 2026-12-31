package agent

import (
	"path/filepath"
	"regexp"
	"syscall"
)

const (
	saysTryAgain = "This computer's chip does not answer now: try again."
	saysRunSetup = "This key does not work on this computer: run asyx setup."

	helperFile = helperName + ".exe"
)

var npmHelper = regexp.MustCompile(npmHelperWindows)

// runtimeFolder is where the install script keeps asyx on Windows: %LOCALAPPDATA%\asyx-runtime.
func runtimeFolder(home string) string {
	if local, ok := syscall.Getenv("LOCALAPPDATA"); ok && local != "" {
		return filepath.Join(local, "asyx-runtime")
	}
	return filepath.Join(home, "AppData", "Local", "asyx-runtime")
}

// helperAttributes: a program without a console of its own opens no window for the helper.
func helperAttributes() *syscall.SysProcAttr {
	const createNoWindow = 0x08000000
	return &syscall.SysProcAttr{CreationFlags: createNoWindow}
}
