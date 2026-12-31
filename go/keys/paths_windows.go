package main

import (
	"os"
	"strings"
	"syscall"
	"unsafe"
)

var finalPath = syscall.NewLazyDLL("kernel32.dll").NewProc("GetFinalPathNameByHandleW")

// realPath is where a path leads once its links are followed, folder links (junctions) too: Windows itself is asked, because Go's
// EvalSymlinks follows no junction since Go 1.23.
func realPath(p string) (string, error) {
	name, err := syscall.UTF16PtrFromString(p)
	if err != nil {
		return "", err
	}
	const share = syscall.FILE_SHARE_READ | syscall.FILE_SHARE_WRITE | syscall.FILE_SHARE_DELETE
	h, err := syscall.CreateFile(name, 0, share, nil, syscall.OPEN_EXISTING, syscall.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return "", &os.PathError{Op: "open", Path: p, Err: err}
	}
	defer syscall.CloseHandle(h)
	out := make([]uint16, 32768) // the longest path Windows has
	n, _, err := finalPath.Call(uintptr(h), uintptr(unsafe.Pointer(&out[0])), uintptr(len(out)), 0)
	if n == 0 || int(n) >= len(out) {
		return "", &os.PathError{Op: "real path", Path: p, Err: err}
	}
	real := syscall.UTF16ToString(out[:n])
	if rest, ok := strings.CutPrefix(real, `\\?\UNC\`); ok {
		return `\\` + rest, nil
	}
	return strings.TrimPrefix(real, `\\?\`), nil
}

// oddPart: Windows drops a dot or a space at the end of a name, so such a part would be another folder than it says.
func oddPart(part string) bool { return strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") }
