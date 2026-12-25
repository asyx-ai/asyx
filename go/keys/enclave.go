//go:build darwin && enclave

// The key in the Secure Enclave: a crypto.Signer that asks the Swift part (enclave.swift) for each signature. build.sh builds the
// Swift part and passes where it is; without the tag enclave there is no chip (none.go).
package main

/*
#cgo LDFLAGS: -lenclave
#include <stdint.h>
int32_t ak_available(void);
int32_t ak_make(uint8_t *out, int32_t capacity);
int32_t ak_public(const uint8_t *blob, int32_t length, uint8_t *out, int32_t capacity);
int32_t ak_sign(const uint8_t *blob, int32_t length, const uint8_t *digest, uint8_t *out, int32_t capacity);
*/
import "C"

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"errors"
	"io"
	"math/big"
	"strings"
)

func pointer(b []byte) *C.uint8_t { return (*C.uint8_t)(&b[0]) }

// answer reads what the Swift part gave: a length, or minus the length of "<kind>:<text>".
func answer(n C.int32_t, out []byte) ([]byte, error) {
	if n > 0 {
		return out[:n], nil
	}
	kind, text, _ := strings.Cut(string(out[:-n]), ":")
	switch kind {
	case "busy":
		return nil, refusal{codeTryAgain, sayTryAgain, text}
	case "nochip":
		return nil, refusal{codeNoChip, sayNoChip, text}
	}
	return nil, refusal{codeRunSetup, sayRunSetup, text}
}

type enclave struct{}

func (enclave) available() bool { return C.ak_available() == 1 }

func (enclave) make() ([]byte, error) {
	out := make([]byte, 4096)
	return answer(C.ak_make(pointer(out), C.int32_t(len(out))), out)
}

func (enclave) open(blob []byte) (crypto.Signer, error) {
	if len(blob) == 0 {
		return nil, refusal{codeRunSetup, sayRunSetup, "the key's reference file is empty"}
	}
	out := make([]byte, 4096)
	point, err := answer(C.ak_public(pointer(blob), C.int32_t(len(blob)), pointer(out), C.int32_t(len(out))), out)
	if err != nil {
		return nil, err
	}
	if len(point) != 65 || point[0] != 4 {
		return nil, refusal{codeRunSetup, sayRunSetup, "not a P-256 public key"}
	}
	public := &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(point[1:33]), Y: new(big.Int).SetBytes(point[33:])}
	return &chipKey{blob: blob, public: public}, nil
}

// chipKey is a crypto.Signer whose private half is in the Secure Enclave. blob is the locked reference to it, which only this Mac's
// chip can use; it is never written anywhere but the reference file and never sent.
type chipKey struct {
	blob   []byte
	public *ecdsa.PublicKey
}

func (k *chipKey) Public() crypto.PublicKey { return k.public }

func (k *chipKey) Sign(_ io.Reader, digest []byte, opts crypto.SignerOpts) ([]byte, error) {
	if opts.HashFunc() != crypto.SHA256 || len(digest) != 32 {
		return nil, errors.New("the helper signs only SHA-256")
	}
	out := make([]byte, 256)
	return answer(C.ak_sign(pointer(k.blob), C.int32_t(len(k.blob)), pointer(digest), pointer(out), C.int32_t(len(out))), out)
}

var theChip chip = enclave{}
