package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"syscall"
	"time"
)

// An agent's key in the computer's chip (a Mac's Secure Enclave, a Windows computer's TPM) is used by the asyx key helper, which asyx installs: this module holds no chip code. It starts
// the helper as a child and talks to it over the child's input and output, with no socket file, in message form 1 of
// clients/asyx-keys/FORM.md: one JSON object a line, hello first, then connect, after which the same stream carries the bytes to and
// from AWS IoT inside the helper's TLS.

const helperForm = 1

// The three answers when a key in the chip does not work, each with its fixed code, as @asyx/agent gives them. What differs on Windows, their
// words and the helper's places, is in helper_mac.go and helper_windows.go.
var (
	keyTryAgain      = &Error{Code: CodeKeyTryAgain, Message: saysTryAgain}
	keyRunSetup      = &Error{Code: CodeKeyRunSetup, Message: saysRunSetup}
	keyReinstallAsyx = &Error{Code: CodeKeyReinstallAsyx, Message: "The asyx key helper is missing, does not start or is too old: install asyx again."}
)

// usesHelper says whether this computer asks the helper: on a Mac or on Windows, or where a test names a stand-in; never with ASYX_KEYS=file.
func usesHelper() bool {
	if keys, _ := syscall.Getenv("ASYX_KEYS"); keys == "file" {
		return false
	}
	_, standIn := syscall.Getenv("ASYX_KEYS_HELPER")
	return runtime.GOOS == "darwin" || runtime.GOOS == "windows" || standIn
}

var versionOf = regexp.MustCompile(`^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$`)

// helperRecord is the file in the asyx folder where an asyx from npm says where its helper is, and npmHelper (of each system) the
// only kind of place it may name: the helper in npm's platform package beside that asyx.
const helperRecord = "keys-helper.json"

// The helper's file (with .exe on Windows), and that only place on a Mac and on Windows.
const (
	helperName       = "asyx-keys"
	npmHelperMac     = `^/.*/node_modules/@asyx/keys-darwin-arm64/libexec/asyx-keys$`
	npmHelperWindows = `^(?:[A-Za-z]:|\\\\[^\\]+)\\(?:.*\\)?node_modules\\@asyx\\keys-win32-(?:x64|arm64)\\libexec\\asyx-keys\.exe$`
)

// helperPath is where the installed helper is: the stand-in a test names; else in the version of asyx that is current (the install
// script's); else where the record in the asyx folder (folder) says an asyx from npm keeps it, even when it is no longer there, which
// then gives keyReinstallAsyx. Empty: none.
func helperPath(home, folder string) string {
	if standIn, ok := syscall.Getenv("ASYX_KEYS_HELPER"); ok && standIn != "" {
		return standIn
	}
	runtimeDir := runtimeFolder(home)
	current, _ := os.ReadFile(filepath.Join(runtimeDir, "current"))
	version := string(current)
	for len(version) > 0 && (version[len(version)-1] == '\n' || version[len(version)-1] == ' ') {
		version = version[:len(version)-1]
	}
	installed := ""
	if versionOf.MatchString(version) {
		installed = filepath.Join(runtimeDir, "versions", version, "libexec", helperFile)
		if _, err := exec.LookPath(installed); err == nil { // a path with a slash: only checks that this file runs
			return installed
		}
	}
	var record struct{ Helper string }
	if text, err := os.ReadFile(filepath.Join(folder, helperRecord)); err == nil && json.Unmarshal(text, &record) == nil && npmHelper.MatchString(record.Helper) {
		return record.Helper
	}
	return installed
}

// helperAnswer is one line from the helper.
type helperAnswer struct {
	Form  int    `json:"form"`
	ID    int    `json:"id"`
	OK    bool   `json:"ok"`
	Forms []int  `json:"forms"`
	Code  string `json:"code"`
	Say   string `json:"say"`
}

// keyErrorOf is the fixed code of a helper's refusal.
func keyErrorOf(code string) *Error {
	switch code {
	case "try_again", "unreachable":
		return keyTryAgain
	case "install_again":
		return keyReinstallAsyx
	}
	return keyRunSetup
}

// helperLink is the stream of a connection that the helper opened: the child's output is read, its input written.
type helperLink struct {
	child *exec.Cmd
	in    io.WriteCloser
	out   *bufio.Reader
	read  interface{ SetReadDeadline(time.Time) error }
	ends  io.Closer // on a system whose pipes know no deadline: what carries the output instead
}

// linkThroughHelper starts the helper for the identity in dir and asks it to connect to the endpoint. A helper that is missing, does
// not start, ends before it answers hello, or does not speak form 1 is keyReinstallAsyx; its refusal of connect is one of the three.
func linkThroughHelper(ctx context.Context, home string, own *identity) (net.Conn, error) {
	folder := filepath.Dir(filepath.Dir(own.dir))
	file := helperPath(home, folder)
	if file == "" {
		return nil, keyReinstallAsyx
	}
	child := exec.Command(file)
	child.Env = append(syscall.Environ(), "ASYX_CONFIG_DIR="+folder)
	child.SysProcAttr = helperAttributes()
	in, err := child.StdinPipe()
	if err != nil {
		return nil, keyReinstallAsyx
	}
	out, err := child.StdoutPipe()
	if err != nil {
		return nil, keyReinstallAsyx
	}
	if child.Start() != nil {
		return nil, keyReinstallAsyx
	}
	l := &helperLink{child: child, in: in, out: bufio.NewReader(out)}
	l.read, _ = out.(interface{ SetReadDeadline(time.Time) error })
	if l.read == nil || l.read.SetReadDeadline(time.Time{}) != nil { // Windows: a read that waits could not be ended in time
		ours, childs := net.Pipe()
		go func() { io.Copy(childs, out); childs.Close() }()
		l.out, l.read, l.ends = bufio.NewReader(ours), ours, ours
	}
	if end, ok := ctx.Deadline(); ok {
		l.SetReadDeadline(end)
	}
	say := func(m map[string]any) (helperAnswer, bool) {
		m["form"] = helperForm
		line, _ := json.Marshal(m)
		if _, err := l.in.Write(append(line, '\n')); err != nil {
			return helperAnswer{}, false
		}
		text, err := l.out.ReadBytes('\n')
		var a helperAnswer
		if err != nil || json.Unmarshal(text, &a) != nil {
			return helperAnswer{}, false
		}
		return a, true
	}
	hello, ok := say(map[string]any{"id": 1, "op": "hello"})
	if !ok || !hello.OK || !slices.Contains(hello.Forms, helperForm) {
		l.Close()
		return nil, keyReinstallAsyx
	}
	identity, _ := filepath.Rel(folder, own.dir)
	connected, ok := say(map[string]any{"id": 2, "op": "connect", "identity": filepath.ToSlash(identity), "host": own.endpoint, "port": 443})
	if !ok {
		l.Close()
		return nil, keyTryAgain // it answered hello and then nothing: the chip did not answer in time
	}
	if !connected.OK {
		l.Close()
		return nil, keyErrorOf(connected.Code)
	}
	l.SetReadDeadline(time.Time{})
	return l, nil
}

func (l *helperLink) Read(p []byte) (int, error)  { return l.out.Read(p) }
func (l *helperLink) Write(p []byte) (int, error) { return l.in.Write(p) }

// CloseWrite ends the child's input: the helper ends its TLS to AWS, and the output ends after it.
func (l *helperLink) CloseWrite() error { return l.in.Close() }

func (l *helperLink) Close() error {
	l.in.Close()
	if l.child.Process != nil {
		l.child.Process.Kill()
	}
	if l.ends != nil {
		l.ends.Close()
	}
	go l.child.Wait() // its end is not waited for here
	return nil
}

func (l *helperLink) LocalAddr() net.Addr  { return helperAddr{} }
func (l *helperLink) RemoteAddr() net.Addr { return helperAddr{} }
func (l *helperLink) SetDeadline(t time.Time) error {
	return l.SetReadDeadline(t)
}
func (l *helperLink) SetReadDeadline(t time.Time) error {
	if l.read == nil {
		return nil
	}
	return l.read.SetReadDeadline(t)
}
func (l *helperLink) SetWriteDeadline(time.Time) error { return nil }

type helperAddr struct{}

func (helperAddr) Network() string { return "asyx-keys" }
func (helperAddr) String() string  { return "asyx-keys" }
