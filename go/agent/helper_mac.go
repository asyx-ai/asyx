//go:build !windows

package agent

import (
	"path/filepath"
	"regexp"
	"syscall"
)

const (
	saysTryAgain = "The Mac's chip does not answer now: try again."
	saysRunSetup = "This key does not work on this Mac: run asyx setup."

	helperFile = helperName
)

var npmHelper = regexp.MustCompile(npmHelperMac)

// runtimeFolder is where the install script keeps asyx.
func runtimeFolder(home string) string { return filepath.Join(home, ".asyx-runtime") }

func helperAttributes() *syscall.SysProcAttr { return nil }
