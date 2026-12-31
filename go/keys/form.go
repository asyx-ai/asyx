package main

import (
	"crypto"
	"fmt"
)

// form is the number of the newest message form this helper speaks (FORM.md); it speaks every form from 1 up to it. A change of a form
// after it is published is a new number, never an edit of that form.
const form = 2

// signForm is the first form with the operation sign.
const signForm = 2

// The codes of FORM.md, each with its one sentence. The first three are the answers of "When a key does not work".
const (
	codeTryAgain     = "try_again"
	codeRunSetup     = "run_setup"
	codeInstallAgain = "install_again"
	codeNoChip       = "no_chip"
	codeKeysInFiles  = "keys_in_files"
	codeNotAWSIoT    = "not_aws_iot"
	codeNotInAsyx    = "not_in_asyx"
	codeKeyThere     = "key_there"
	codeNoCert       = "no_certificate"
	codeUnreachable  = "unreachable"
	codeBadMessage   = "bad_message"
	codeNoKey        = "no_key" // since form 2
)

// The sentences that name the computer or its chip are the system's own: words_mac.go and words_windows.go.
const (
	sayInstallAgain = "The asyx key helper is missing or does not start: install asyx again."
	sayTooOld       = "This asyx key helper is too old for message form %d: install asyx again."
	sayKeysInFiles  = "Keys are kept in files on this computer, so no key is made in the chip."
	sayNotAWSIoT    = "The asyx key helper connects only to AWS IoT."
	sayNotInAsyx    = "The asyx key helper works only for an identity in the asyx folder."
	sayKeyThere     = "This identity has a key in the chip already."
	sayNoCert       = "This identity has no certificate to connect with."
	sayUnreachable  = "AWS IoT cannot be reached now: try again."
	sayBadMessage   = "The asyx key helper did not understand the message."
	sayNoKey        = "This identity has no key in the chip."
)

// refusal is an answer with ok false: a code, its sentence, and for the helper's own error output why.
type refusal struct {
	code, say, why string
}

func (r refusal) Error() string {
	if r.why == "" {
		return r.say
	}
	return fmt.Sprintf("%s (%s)", r.say, r.why)
}

// refusedCertificate is the refusal of a server whose certificate is refused for its dates: the same code and sentence as
// any other server that cannot be reached, and which of the two dates. A computer whose clock is wrong refuses a good certificate so.
type refusedCertificate struct {
	refusal
	dates string
}

func (r refusedCertificate) Unwrap() error { return r.refusal }

// What the field certificate of a refusal says.
const (
	certificateEnded    = "ended"
	certificateNotBegun = "not_begun"
)

func tooOld(asked int) refusal { return refusal{codeInstallAgain, fmt.Sprintf(sayTooOld, asked), ""} }

// chip is the Mac's Secure Enclave: enclave.go, or none.go in a build without it. Tests put one of their own in its place.
type chip interface {
	available() bool
	// make makes a new key and gives its locked reference.
	make() ([]byte, error)
	// open gives the key of a locked reference, for signing.
	open(blob []byte) (crypto.Signer, error)
}
