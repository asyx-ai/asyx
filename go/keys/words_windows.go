package main

// A Windows computer keeps its keys in its TPM, which people read as "this computer's chip".
const (
	sayTryAgain = "This computer's chip does not answer now: try again."
	sayRunSetup = "This key does not work on this computer: run asyx setup."
	sayNoChip   = "This computer has no chip that Windows can keep keys in, so its keys are kept in files."
)
