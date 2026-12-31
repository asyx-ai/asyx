package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
)

// What tpm_windows.go does that is no call to Windows: what the TPM's errors mean for asyx, and the reference file. It is
// in a file of every system so that every system tests it.

// passing says whether Windows' error is one that goes away by itself: the TPM or its service is busy, starting or out of room.
func passing(status uint32) bool {
	switch status {
	case 0x80280800, 0x80280801, 0x80280802, 0x80280803, // TPM_E_RETRY, NEEDS_SELFTEST, DOING_SELFTEST, DEFEND_LOCK_RUNNING
		0x80284006, 0x80284008, 0x80284009, 0x8028400A, 0x8028400B, 0x8028400D, // TBS_E_IOERROR, SERVICE_NOT_RUNNING, TOO_MANY_TBS_CONTEXTS, TOO_MANY_RESOURCES, SERVICE_START_PENDING, COMMAND_CANCELED
		0x80290401, 0x80090030, 0x8009000E: // TPM_E_PCP_DEVICE_NOT_READY, NTE_DEVICE_NOT_READY, NTE_NO_MEMORY
		return true
	}
	return status >= 0x80280900 && status <= 0x8028097F // a TPM 2.0's own warnings, such as RETRY, TESTING and LOCKOUT
}

// refused gives Windows' error as one of the helper's answers.
func refused(what string, status uint32) error {
	why := fmt.Sprintf("%s: 0x%08x", what, status)
	if passing(status) {
		return refusal{codeTryAgain, sayTryAgain, why}
	}
	return refusal{codeRunSetup, sayRunSetup, why}
}

// notOpened gives the error of a key service that does not open. "Not ready" is there also what a computer without a TPM answers, so
// Windows is asked whether there is one: with a TPM that is still starting the key is good, and only has to be asked for again.
func notOpened(status uint32, hasTPM func() bool) error {
	notReady := status == 0x80090030 || status == 0x80290401
	if passing(status) && (!notReady || hasTPM()) {
		return refused("open the TPM's key service", status)
	}
	return refusal{codeNoChip, sayNoChip, fmt.Sprintf("open the TPM's key service: 0x%08x", status)}
}

// sealed is the reference file of a key in the TPM: the SHA-256 of the locked form, then the locked form. Windows' import trusts what it
// is given, and damaged bytes corrupt the memory of the program that asks; unsealed gives it only bytes that Windows made.
func sealed(locked []byte) []byte {
	sum := sha256.Sum256(locked)
	return append(sum[:], locked...)
}

func unsealed(reference []byte) ([]byte, error) {
	if len(reference) <= sha256.Size {
		return nil, refusal{codeRunSetup, sayRunSetup, "the key's reference file is not whole"}
	}
	locked := reference[sha256.Size:]
	if sum := sha256.Sum256(locked); !bytes.Equal(sum[:], reference[:sha256.Size]) {
		return nil, refusal{codeRunSetup, sayRunSetup, "the key's reference file is damaged"}
	}
	return locked, nil
}
