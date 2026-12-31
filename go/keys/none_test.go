//go:build !windows && !(darwin && enclave)

package main

import "testing"

// A build without the Secure Enclave part has no chip: it makes and opens no key.
func TestBuildWithoutChip(t *testing.T) {
	if theChip.available() {
		t.Fatal("a chip without the Swift part")
	}
	for _, err := range []error{func() error { _, e := theChip.make(); return e }(), func() error { _, e := theChip.open([]byte{1}); return e }()} {
		if r, ok := err.(refusal); !ok || r.code != codeNoChip {
			t.Fatal(err)
		}
	}
}
