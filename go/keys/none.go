//go:build !windows && !(darwin && enclave)

package main

import "crypto"

// noChip is the chip of a build without the Swift part: there is none, so no key is made or opened.
type noChip struct{}

func (noChip) available() bool { return false }
func (noChip) make() ([]byte, error) {
	return nil, refusal{codeNoChip, sayNoChip, "built without the Secure Enclave part"}
}
func (noChip) open([]byte) (crypto.Signer, error) {
	return nil, refusal{codeNoChip, sayNoChip, "built without the Secure Enclave part"}
}

var theChip chip = noChip{}
