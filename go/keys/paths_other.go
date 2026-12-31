//go:build !windows

package main

import "path/filepath"

// realPath is where a path leads once its links are followed.
func realPath(p string) (string, error) { return filepath.EvalSymlinks(p) }

// oddPart: a part of an identity that the system would read as another name. There is none here.
func oddPart(string) bool { return false }
