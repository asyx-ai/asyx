package agent

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// TestOneKeyFile: in this module privatekey.go alone reads an identity's key, parses it, or gives it to TLS, and its
// keyPlace says where each identity's key is: today a file in the identity's folder.
func TestOneKeyFile(t *testing.T) {
	naming := map[string]*regexp.Regexp{
		"private.pem.key":     regexp.MustCompile(`private\.pem\.key`),
		"a parsed key":        regexp.MustCompile(`Parse(PKCS8|PKCS1|EC)PrivateKey`),
		"a key given to TLS":  regexp.MustCompile(`PrivateKey:|GetClientCertificate|tls\.X509KeyPair|tls\.LoadX509KeyPair`),
		"a signer":            regexp.MustCompile(`crypto\.Signer`),
		"where a key is kept": regexp.MustCompile(`func keyPlace\b`),
	}
	files, _ := filepath.Glob("*.go")
	seen := 0
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		text, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		seen++
		for name, rule := range naming {
			if f != "privatekey.go" && rule.Match(text) {
				t.Errorf("%s: %s", f, name)
			}
			if f == "privatekey.go" && !rule.Match(text) {
				t.Errorf("privatekey.go has no %s", name)
			}
		}
	}
	if seen < 8 {
		t.Fatalf("only %d files", seen)
	}
	for _, id := range []string{"app_0A1B2C3D4E5F", "agent_0123456789AB"} {
		if keyPlace(id) != "file" {
			t.Errorf("keyPlace(%s) = %s", id, keyPlace(id))
		}
	}
	dir := t.TempDir()
	if readKey(dir, "agent_0123456789AB") != nil {
		t.Error("a key read from an empty folder")
	}
}
