package agent

import "testing"

// The test itself is in pipe_test.go, which Windows does not compile. It is skipped here by its name.
func TestOnlyTheCodeIsReadThere(t *testing.T) {
	t.Skip("a named pipe in a folder shows what is read there, and Windows has none")
}
