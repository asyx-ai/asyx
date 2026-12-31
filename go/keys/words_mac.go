//go:build !windows

package main

const (
	sayTryAgain = "The Mac's chip does not answer now: try again."
	sayRunSetup = "This key does not work on this Mac: run asyx setup."
	sayNoChip   = "This Mac has no Secure Enclave, so its keys are kept in files."
)
