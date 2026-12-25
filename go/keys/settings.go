package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// The setting that keeps keys in files: tests, rehearsal and trial copies, and the trial of an archive before it is signed set it. While
// it is set the helper makes no key in the chip.
//
//	ASYX_KEYS_IN_FILES=1                                  in the environment, or
//	"keys": "files"   in ~/.asyx-runtime/settings.json    the settings file of asyx (its upgrade settings live there too)
const filesVariable = "ASYX_KEYS_IN_FILES"

func keysInFiles(env func(string) string, home string) bool {
	if v := strings.TrimSpace(env(filesVariable)); v != "" && v != "0" {
		return true
	}
	if home == "" {
		return false
	}
	b, err := os.ReadFile(filepath.Join(home, ".asyx-runtime", "settings.json"))
	if err != nil {
		return false
	}
	var s struct {
		Keys string `json:"keys"`
	}
	return json.Unmarshal(b, &s) == nil && s.Keys == "files"
}

// asyxFolder is where asyx keeps its identities: ASYX_CONFIG_DIR when it is set, as for asyx itself, otherwise ~/.asyx.
func asyxFolder(env func(string) string, home string) string {
	if v := strings.TrimSpace(env("ASYX_CONFIG_DIR")); v != "" {
		return v
	}
	if home == "" {
		return ""
	}
	return filepath.Join(home, ".asyx")
}
