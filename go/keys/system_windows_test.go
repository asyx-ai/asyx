package main

import (
	"bufio"
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"testing"
)

// onlyMine: the file's access list names this user, SYSTEM and the Administrators, and nobody else. Its mode says nothing on Windows.
func onlyMine(t *testing.T, file string) {
	t.Helper()
	me, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	ask := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "(Get-Acl -LiteralPath $env:ASYX_FILE).Access | ForEach-Object { $_.AccessControlType.ToString() + ' ' + $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }")
	ask.Env = append(os.Environ(), "ASYX_FILE="+file)
	out, err := ask.CombinedOutput()
	if err != nil {
		t.Fatalf("access list: %v %s", err, out)
	}
	lines := strings.Fields(strings.ReplaceAll(string(out), "Allow ", ""))
	mine := false
	for _, sid := range lines {
		switch sid {
		case me.Uid:
			mine = true
		case "S-1-5-18", "S-1-5-32-544":
		default:
			t.Fatalf("%s can reach the reference file: %q", sid, out)
		}
	}
	if !mine {
		t.Fatalf("this user is not in the access list: %q", out)
	}
	t.Logf("access list: %q", lines)
}

// linkFolder makes a folder link (a junction), which needs no administrator, as a symbolic link would.
func linkFolder(t *testing.T, to, link string) {
	t.Helper()
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", link, to).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
}

func saysHere(mac string) string {
	return strings.NewReplacer("The Mac's chip", "This computer's chip", "this Mac", "this computer").Replace(mac)
}

// The names of a Mac are taken on Windows; what Windows alone would read as another place is refused.
func TestWindowsC7Identities(t *testing.T) {
	r := newRig(t)
	r.okay(`{"form":1,"op":"make","identity":"certs/cli_A"}`)
	onlyMine(t, filepath.Join(r.folder, "certs", "cli_A", refFile))
	for _, id := range []string{"certs/../../x", `certs\cli_A`, `C:\x`, "C:/x", "C:x", "/x", "//server/share", "certs/cli_A:s", "certs/nul", "con",
		"certs/cli_A.", "certs/cli_A ", ".. /x", "...", "certs/.. "} {
		b, _ := json.Marshal(id)
		r.refused(`{"form":1,"op":"make","identity":`+string(b)+`}`, codeNotInAsyx)
		r.refused(`{"form":1,"op":"csr","name":"x","identity":`+string(b)+`}`, codeNotInAsyx)
	}
	if r.chip.made != 1 {
		t.Fatal("made a key under a wrong name")
	}
}

// A folder link is followed: out of the asyx folder it is refused, inside it is taken. A session over ssh follows no folder link at all, so
// there every link is refused before the helper compares the places, and this test is skipped: run it from a window.
func TestWindowsC7Links(t *testing.T) {
	r := newRig(t)
	r.okay(`{"form":1,"op":"make","identity":"certs/cli_A"}`)
	outside := t.TempDir()
	if err := os.MkdirAll(filepath.Join(outside, "cli_B"), 0o700); err != nil {
		t.Fatal(err)
	}
	linkFolder(t, outside, filepath.Join(r.folder, "out"))
	linkFolder(t, filepath.Join(outside, "gone"), filepath.Join(r.folder, "nowhere"))
	linkFolder(t, filepath.Join(r.folder, "certs"), filepath.Join(r.folder, "within"))
	linkFolder(t, r.folder, filepath.Join(r.folder, "itself"))
	for _, id := range []string{"out", "out/cli_B", "out/new", "nowhere", "nowhere/x", "itself"} {
		r.refused(`{"form":1,"op":"make","identity":"`+id+`"}`, codeNotInAsyx)
		r.refused(`{"form":1,"op":"csr","name":"x","identity":"`+id+`"}`, codeNotInAsyx)
	}
	if entries, _ := os.ReadDir(filepath.Join(outside, "cli_B")); len(entries) != 0 || r.chip.made != 1 {
		t.Fatal("wrote outside the asyx folder")
	}
	if _, err := os.ReadDir(filepath.Join(r.folder, "within")); errors.Is(err, syscall.Errno(448)) {
		t.Skip("every link was refused, but Windows follows none in this session (ERROR_UNTRUSTED_MOUNT_POINT, as over ssh)")
	}
	r.okay(`{"form":1,"op":"csr","name":"x","identity":"within/cli_A"}`)
}

// The settings file of the asyx that asyx.ps1 installed says "files" too.
func TestWindowsC3FilesSetting(t *testing.T) {
	local := t.TempDir()
	env := func(k string) string { return map[string]string{"LOCALAPPDATA": local}[k] }
	if keysInFiles(env, t.TempDir()) {
		t.Fatal("set with nothing")
	}
	write(t, filepath.Join(local, "asyx-runtime", "settings.json"), []byte(`{"keys":"files"}`))
	if !keysInFiles(env, t.TempDir()) {
		t.Fatal("not seen")
	}
}

// One real run with this computer's TPM, in a temporary folder, for a user who is no administrator. It runs only
// with ASYX_KEYS_CHIP_TEST=1, as the Mac's (chip_test.go). The key has no name in Windows, so it is gone with its reference file.
func TestWindowsC1RealTPM(t *testing.T) {
	if os.Getenv("ASYX_KEYS_CHIP_TEST") != "1" {
		t.Skip("set ASYX_KEYS_CHIP_TEST=1 for the run with this computer's TPM")
	}
	if !hasTPM() {
		t.Fatal("Windows names no TPM 2.0 here")
	}
	if !(tpm{}).available() {
		t.Fatal("this computer has no TPM 2.0 that Windows can use")
	}
	r := newRig(t)
	r.h.chip = tpm{}
	if a := r.okay(`{"form":1,"op":"hello"}`); a["keys"] != "enclave" {
		t.Fatal(a)
	}
	made := r.okay(`{"form":1,"op":"make","identity":"certs/cli_A"}`)
	dir := filepath.Join(r.folder, "certs", "cli_A")
	ref := filepath.Join(dir, refFile)
	onlyMine(t, ref)
	if entries, _ := os.ReadDir(dir); made["key_storage"] != "enclave" || len(entries) != 1 {
		t.Fatalf("%v %v", made, entries)
	}
	blob, _ := os.ReadFile(ref)

	// Windows does not give the key out, in any of its forms
	signer, err := (tpm{}).open(blob)
	if err != nil {
		t.Fatal(err)
	}
	for _, form := range []string{"ECCPRIVATEBLOB", "PRIVATEBLOB", "PKCS8_PRIVATEKEY"} {
		if b, err := export(signer.(*tpmKey).handle, wide(form)); err == nil {
			t.Errorf("Windows gave %d bytes as %s", len(b), form)
		} else {
			t.Logf("%s: %v", form, err)
		}
	}
	digest := sha256.Sum256([]byte("asyx"))
	if sig, err := signer.Sign(rand.Reader, digest[:], crypto.SHA256); err != nil || !ecdsa.VerifyASN1(signer.Public().(*ecdsa.PublicKey), digest[:], sig) {
		t.Fatalf("signature: %v", err)
	}

	// a certificate request, and TLS with it to a local server that plays AWS IoT
	csr := r.okay(`{"form":1,"op":"csr","identity":"certs/cli_A","name":"cli_A"}`)
	r.issue(filepath.Join("certs", "cli_A"), csr["csr"].(string))
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":1,"op":"connect","identity":"certs/cli_A","host":"` + iotHost + `"}` + "\n"))
	conn, err := r.h.serve()
	if err != nil || conn == nil {
		t.Fatalf("connect: %v %s %s", err, r.out.String(), r.log.String())
	}
	defer conn.Close()
	echo(t, conn)
	if bytes.Contains(r.out.Bytes(), blob) || regexp.MustCompile("PRIVATE KEY").MatchString(r.out.String()+r.log.String()) {
		t.Fatal("an answer holds the key's reference")
	}

	// a file that is damaged, and a locked form that this TPM did not make: another computer's, or this one's after its TPM was cleared
	locked, _ := unsealed(blob)
	other := bytes.Clone(locked)
	other[len(other)-int(binary.LittleEndian.Uint32(other[32:]))-20] ^= 0xA5 // in the private part, which stands before the last one
	for _, bad := range [][]byte{blob[:100], append(bytes.Clone(blob[:32]), other...), sealed(other)} {
		write(t, ref, bad)
		for _, line := range []string{`{"form":1,"op":"csr","identity":"certs/cli_A","name":"cli_A"}`, `{"form":1,"op":"connect","identity":"certs/cli_A","host":"` + iotHost + `"}`} {
			if a := r.refused(line, codeRunSetup); a["say"] != "This key does not work on this computer: run asyx setup." {
				t.Fatal(a)
			}
		}
	}
	t.Log(r.log.String())
}
