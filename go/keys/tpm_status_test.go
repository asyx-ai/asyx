package main

import (
	"bytes"
	"errors"
	"testing"
)

// An error of the TPM that passes says "try again"; any other says that the key does not work here; a key service that
// does not open says that there is no chip, unless it is only busy.
func TestTPMStatus(t *testing.T) {
	code := func(err error) string {
		var r refusal
		if !errors.As(err, &r) {
			t.Fatal(err)
		}
		return r.code
	}
	for status, want := range map[uint32]string{0x80280800: codeTryAgain, 0x80280921: codeTryAgain, 0x80280922: codeTryAgain, 0x8028400B: codeTryAgain, 0x80090030: codeTryAgain,
		0x80090005: codeRunSetup, 0x80090016: codeRunSetup, 0x8028001F: codeRunSetup, 0x80280980: codeRunSetup, 0x8028008B: codeRunSetup} {
		if got := code(refused("sign", status)); got != want {
			t.Errorf("0x%08x: %s, not %s", status, got, want)
		}
	}
	// "not ready": no chip on a computer without a TPM, and try again on one whose TPM is starting, so that a good key is not put aside
	for status, want := range map[uint32][2]string{0x8028400F: {codeNoChip, codeNoChip}, 0x80090029: {codeNoChip, codeNoChip}, 0x80090030: {codeNoChip, codeTryAgain}, 0x80290401: {codeNoChip, codeTryAgain},
		0x8028400B: {codeTryAgain, codeTryAgain}, 0x80280922: {codeTryAgain, codeTryAgain}} {
		for i, has := range []bool{false, true} {
			if got := code(notOpened(status, func() bool { return has })); got != want[i] {
				t.Errorf("not opened, 0x%08x, a TPM: %v: %s, not %s", status, has, got, want[i])
			}
		}
	}
}

// A reference file that is empty, cut or damaged is refused before Windows sees it.
func TestTPMReference(t *testing.T) {
	locked := []byte("the locked form")
	reference := sealed(locked)
	if got, err := unsealed(reference); err != nil || !bytes.Equal(got, locked) {
		t.Fatalf("%q %v", got, err)
	}
	bad := [][]byte{nil, locked, reference[:32], reference[:len(reference)-1], append(bytes.Clone(reference), 0)}
	for i := range reference {
		b := bytes.Clone(reference)
		b[i] ^= 1
		bad = append(bad, b)
	}
	for _, b := range bad {
		var r refusal
		if _, err := unsealed(b); !errors.As(err, &r) || r.code != codeRunSetup {
			t.Fatalf("%q: %v", b, err)
		}
	}
}
