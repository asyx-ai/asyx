//go:build darwin && enclave

package main

import (
	"bufio"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// One real run on this Mac: a key in its Secure Enclave, a certificate request signed by it, and TLS with it to a local test server
// that plays AWS IoT. It runs only when ASYX_KEYS_CHIP_TEST=1 (test.sh chip sets it). The key and its reference file are in a
// temporary folder, never in ~/.asyx, and the reference file is removed at the end, which destroys the key: a key of this kind lives
// only in its reference.
func TestRealChipOnThisMac(t *testing.T) {
	if os.Getenv("ASYX_KEYS_CHIP_TEST") != "1" {
		t.Skip("set ASYX_KEYS_CHIP_TEST=1 for the run with this Mac's chip")
	}
	if !(enclave{}).available() {
		t.Fatal("this Mac has no Secure Enclave")
	}
	r := newRig(t)
	r.h.chip = enclave{}
	if home, _ := os.UserHomeDir(); strings.HasPrefix(r.folder, filepath.Join(home, ".asyx")) {
		t.Fatal("the test folder is in ~/.asyx")
	}
	ref := filepath.Join(r.folder, "a", refFile)
	t.Cleanup(func() {
		if err := os.Remove(ref); err != nil && !os.IsNotExist(err) {
			t.Error(err)
		}
		if _, err := os.Stat(ref); !os.IsNotExist(err) {
			t.Error("the reference file is still there")
		}
		t.Log("the key's reference file is removed, so the key is gone")
	})
	if a := r.okay(`{"form":1,"op":"hello"}`); a["keys"] != "enclave" {
		t.Fatal(a)
	}
	made := r.okay(`{"form":1,"op":"make","identity":"a"}`)
	var said bytes.Buffer
	said.Write(r.out.Bytes())
	info, err := os.Stat(ref)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("reference file: %v %v", info, err)
	}
	blob, _ := os.ReadFile(ref)
	csr := r.okay(`{"form":1,"op":"csr","identity":"a","name":"chip-test"}`)
	said.Write(r.out.Bytes())
	r.issue("a", csr["csr"].(string))
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":1,"op":"connect","identity":"a","host":"` + iotHost + `"}` + "\n"))
	conn, err := r.h.serve()
	if err != nil || conn == nil {
		t.Fatalf("connect: %v %s %s", err, r.out.String(), r.log.String())
	}
	defer conn.Close()
	said.Write(r.out.Bytes())
	echo(t, conn)
	if bytes.Contains(said.Bytes(), blob) || strings.Contains(said.String(), "PRIVATE KEY") {
		t.Fatal("an answer holds the key's reference")
	}
	if !strings.Contains(made["public_key"].(string), "PUBLIC KEY") {
		t.Fatal(made)
	}
}
