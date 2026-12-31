package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// fakeChip stands in for the Secure Enclave in these tests: its "locked reference" is the private scalar itself, so a test that finds
// no reference in any answer finds no private key's bytes in it either.
type fakeChip struct {
	none  bool
	fail  error // what make and open give, when set
	made  int
	blobs [][]byte
}

func (c *fakeChip) available() bool { return !c.none }

func (c *fakeChip) make() ([]byte, error) {
	if c.fail != nil {
		return nil, c.fail
	}
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	c.made++
	blob := k.D.FillBytes(make([]byte, 32))
	c.blobs = append(c.blobs, blob)
	return blob, nil
}

func (c *fakeChip) open(blob []byte) (crypto.Signer, error) {
	if c.fail != nil {
		return nil, c.fail
	}
	if len(blob) != 32 {
		return nil, refusal{codeRunSetup, sayRunSetup, "not a key of this chip"}
	}
	k := new(ecdsa.PrivateKey)
	k.Curve, k.D = elliptic.P256(), new(big.Int).SetBytes(blob)
	k.X, k.Y = k.Curve.ScalarBaseMult(blob)
	return k, nil
}

// The placeholder endpoint of the public copy: a name of the form AWS IoT gives, for no real account.
const iotHost = "your-endpoint.iot.region.amazonaws.com"

type rig struct {
	t      *testing.T
	folder string
	chip   *fakeChip
	h      *helper
	out    bytes.Buffer
	log    bytes.Buffer
	dialed []string
	server net.Listener
	maxTLS uint16 // the test server's highest TLS version; 0 is Go's own
	// how far from now the test server's certificate begins and ends; both 0 is an hour before and an hour after
	begins, ends time.Duration
}

func newRig(t *testing.T) *rig {
	t.Helper()
	r := &rig{t: t, folder: t.TempDir(), chip: &fakeChip{}}
	r.h = &helper{folder: r.folder, chip: r.chip, out: &r.out, log: &r.log}
	r.h.dial = func(ctx context.Context, network, address string) (net.Conn, error) {
		r.dialed = append(r.dialed, address)
		if r.server == nil {
			return nil, errors.New("no server")
		}
		return (&net.Dialer{}).DialContext(ctx, "tcp", r.server.Addr().String())
	}
	return r
}

// ask sends one message line and gives the answer.
func (r *rig) ask(line string) map[string]any {
	r.t.Helper()
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(line + "\n"))
	if _, err := r.h.serve(); err != nil {
		r.t.Fatal(err)
	}
	var a map[string]any
	if err := json.Unmarshal(r.out.Bytes(), &a); err != nil {
		r.t.Fatalf("not one answer line: %q", r.out.String())
	}
	if a["form"] != float64(1) {
		r.t.Fatalf("answer without form 1: %v", a)
	}
	return a
}

func (r *rig) refused(line, code string) map[string]any {
	r.t.Helper()
	a := r.ask(line)
	if a["ok"] != false || a["code"] != code {
		r.t.Fatalf("%s: want code %s, got %v", line, code, a)
	}
	return a
}

func (r *rig) okay(line string) map[string]any {
	r.t.Helper()
	a := r.ask(line)
	if a["ok"] != true {
		r.t.Fatalf("%s: refused: %v (%s)", line, a, r.log.String())
	}
	return a
}

// issue plays AWS IoT's part for an identity: a test root written as AmazonRootCA1.pem, the identity's certificate made from its
// certificate request, and a TLS server for iotHost that asks for that certificate and echoes what it reads.
func (r *rig) issue(identity, csrPEM string) {
	r.t.Helper()
	root, rootKey := newCA(r.t)
	block, _ := pem.Decode([]byte(csrPEM))
	csr, err := x509.ParseCertificateRequest(block.Bytes)
	if err != nil || csr.CheckSignature() != nil {
		r.t.Fatalf("certificate request: %v", err)
	}
	der, err := x509.CreateCertificate(rand.Reader, &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: csr.Subject, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}, root, csr.PublicKey, rootKey)
	if err != nil {
		r.t.Fatal(err)
	}
	dir := filepath.Join(r.folder, identity)
	write(r.t, filepath.Join(dir, certFile), pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	write(r.t, filepath.Join(dir, caFile), pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: root.Raw}))
	if r.begins == 0 && r.ends == 0 {
		r.begins, r.ends = -time.Hour, time.Hour
	}
	r.server = serveTLS(r.t, root, rootKey, r.maxTLS, r.begins, r.ends)
}

func newCA(t *testing.T) (*x509.Certificate, *ecdsa.PrivateKey) {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	der, err := x509.CreateCertificate(rand.Reader, &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test root"}, NotBefore: time.Now().Add(-time.Hour),
		NotAfter: time.Now().Add(time.Hour), IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign,
	}, &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test root"}}, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert, _ := x509.ParseCertificate(der)
	return cert, key
}

func serveTLS(t *testing.T, root *x509.Certificate, rootKey *ecdsa.PrivateKey, maxTLS uint16, begins, ends time.Duration) net.Listener {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	der, err := x509.CreateCertificate(rand.Reader, &x509.Certificate{
		SerialNumber: big.NewInt(3), Subject: pkix.Name{CommonName: iotHost}, DNSNames: []string{iotHost},
		NotBefore: time.Now().Add(begins), NotAfter: time.Now().Add(ends), ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}, root, &key.PublicKey, rootKey)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(root)
	l, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}},
		ClientAuth:   tls.RequireAndVerifyClientCert, ClientCAs: pool, NextProtos: []string{"x-amzn-mqtt-ca"}, MaxVersion: maxTLS,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() { defer c.Close(); _, _ = io.Copy(c, c) }()
		}
	}()
	return l
}

func write(t *testing.T, path string, b []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// echo sends bytes through a connection the helper opened and reads them back from the test server.
func echo(t *testing.T, c *tls.Conn) {
	t.Helper()
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := c.Write([]byte("ping")); err != nil {
		t.Fatal(err)
	}
	b := make([]byte, 4)
	if _, err := io.ReadFull(c, b); err != nil || string(b) != "ping" {
		t.Fatalf("echo: %q %v", b, err)
	}
	if p := c.ConnectionState().NegotiatedProtocol; p != "x-amzn-mqtt-ca" {
		t.Fatalf("ALPN %q", p)
	}
}

func TestThreeOperations(t *testing.T) {
	r := newRig(t)
	id := "certs/thing-1"
	a := r.okay(`{"form":1,"id":1,"op":"make","identity":"certs/thing-1"}`)
	if a["id"] != float64(1) || a["key_storage"] != "enclave" || !strings.Contains(a["public_key"].(string), "BEGIN PUBLIC KEY") {
		t.Fatalf("make: %v", a)
	}
	ref := filepath.Join(r.folder, id, refFile)
	onlyMine(t, ref)
	if _, err := os.Stat(filepath.Join(r.folder, id, "private.pem.key")); !os.IsNotExist(err) {
		t.Fatal("the helper wrote private.pem.key")
	}
	c := r.okay(`{"form":1,"id":"two","op":"csr","identity":"certs/thing-1","name":"thing-1"}`)
	block, _ := pem.Decode([]byte(c["csr"].(string)))
	csr, err := x509.ParseCertificateRequest(block.Bytes)
	if err != nil || csr.CheckSignature() != nil || csr.Subject.CommonName != "thing-1" {
		t.Fatalf("csr: %v %v", csr, err)
	}
	pub, _ := pem.Decode([]byte(a["public_key"].(string)))
	want, _ := x509.ParsePKIXPublicKey(pub.Bytes)
	if !want.(*ecdsa.PublicKey).Equal(csr.PublicKey) {
		t.Fatal("the request is not for the key that was made")
	}
	r.issue(id, c["csr"].(string))
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":1,"id":3,"op":"connect","identity":"certs/thing-1","host":"` + iotHost + `"}` + "\n"))
	conn, err := r.h.serve()
	if err != nil || conn == nil {
		t.Fatalf("connect: %v %s %s", err, r.out.String(), r.log.String())
	}
	defer conn.Close()
	if !strings.Contains(r.out.String(), `"ok":true`) || r.dialed[0] != iotHost+":443" {
		t.Fatalf("connect: %s %v", r.out.String(), r.dialed)
	}
	echo(t, conn)
}

// The stream after the connect answer carries the connection's bytes both ways, bytes already sent with the message included.
func TestStreamAfterConnect(t *testing.T) {
	r := newRig(t)
	r.okay(`{"form":1,"op":"make","identity":"a"}`)
	r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
	inR, inW := io.Pipe()
	r.h.in = bufio.NewReader(inR)
	var out safeBuffer
	r.h.out = &out
	done := make(chan struct{})
	go func() {
		conn, _ := r.h.serve()
		if conn != nil {
			r.h.carry(conn, inR, &out)
		}
		close(done)
	}()
	_, _ = inW.Write([]byte(`{"form":1,"op":"connect","identity":"a","host":"` + iotHost + `","port":443}` + "\nhello"))
	deadline := time.Now().Add(10 * time.Second)
	for !strings.HasSuffix(out.String(), "hello") && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if !regexp.MustCompile(`^\{[^\n]*"ok":true[^\n]*\}\nhello$`).MatchString(out.String()) {
		t.Fatalf("stream: %q", out.String())
	}
	inW.Close()
	<-done
}

type safeBuffer struct {
	mu chan struct{}
	b  bytes.Buffer
}

func (s *safeBuffer) lock() {
	if s.mu == nil {
		s.mu = make(chan struct{}, 1)
	}
	s.mu <- struct{}{}
}
func (s *safeBuffer) Write(p []byte) (int, error) {
	s.lock()
	defer func() { <-s.mu }()
	return s.b.Write(p)
}
func (s *safeBuffer) String() string { s.lock(); defer func() { <-s.mu }(); return s.b.String() }

func TestRefusesAnyOtherHost(t *testing.T) {
	r := newRig(t)
	r.okay(`{"form":1,"op":"make","identity":"a"}`)
	r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
	for _, target := range []string{
		`"host":"github.com"`, `"host":"localhost"`, `"host":"127.0.0.1"`, `"host":"::1"`, `"host":""`, `"host":"amazonaws.com"`,
		`"host":"` + iotHost + `.github.com"`, `"host":"` + iotHost + `:443"`, `"host":"` + strings.ToUpper(iotHost) + `"`,
		`"host":"` + iotHost + `."`, `"host":"more.` + iotHost + `"`, `"host":"` + strings.Replace(iotHost, ".iot.", ".s3.", 1) + `"`,
		`"host":"` + iotHost + `","port":22`, `"host":"` + iotHost + `","port":80`,
	} {
		a := r.refused(`{"form":1,"op":"connect","identity":"a",`+target+`}`, codeNotAWSIoT)
		if a["say"] != sayNotAWSIoT {
			t.Fatalf("%s: %v", target, a)
		}
	}
	if len(r.dialed) != 0 {
		t.Fatalf("dialed %v", r.dialed)
	}
	if conn := r.h.handle(request{Form: 1, Op: "connect", Identity: "a", Host: iotHost, Port: 8883}); conn == nil {
		t.Fatal("port 8883 of AWS IoT refused")
	} else {
		conn.Close()
	}
}

func TestNoAnswerGivesKeyBytes(t *testing.T) {
	r := newRig(t)
	var said bytes.Buffer
	for _, line := range []string{
		`{"form":1,"op":"hello"}`, `{"form":1,"op":"make","identity":"a"}`, `{"form":1,"op":"make","identity":"a"}`,
		`{"form":1,"op":"csr","identity":"a","name":"a"}`, `{"form":1,"op":"export","identity":"a"}`, `{"form":1,"op":"key","identity":"a"}`,
		`{"form":1,"op":"connect","identity":"a","host":"` + iotHost + `"}`,
	} {
		r.ask(line)
		said.Write(r.out.Bytes())
	}
	said.Write(r.log.Bytes())
	if len(r.chip.blobs) != 1 {
		t.Fatalf("keys made: %d", len(r.chip.blobs))
	}
	blob := r.chip.blobs[0]
	for _, form := range []string{string(blob), hex.EncodeToString(blob), base64.StdEncoding.EncodeToString(blob), base64.RawURLEncoding.EncodeToString(blob)} {
		if strings.Contains(said.String(), form) {
			t.Fatal("an answer holds the key's bytes")
		}
	}
	if strings.Contains(said.String(), "PRIVATE KEY") {
		t.Fatal("an answer holds a private key")
	}
}

func TestMessageForms(t *testing.T) {
	r := newRig(t)
	a := r.okay(`{"form":1,"id":7,"op":"hello"}`)
	if a["id"] != float64(7) || len(a["forms"].([]any)) != 1 || a["forms"].([]any)[0] != float64(1) || a["keys"] != "enclave" {
		t.Fatalf("hello: %v", a)
	}
	a = r.refused(`{"form":3,"id":8,"op":"hello"}`, codeInstallAgain)
	if a["say"] != "This asyx key helper is too old for message form 3: install asyx again." || a["id"] != float64(8) {
		t.Fatalf("form 3: %v", a)
	}
	r.refused(`{"op":"hello"}`, codeBadMessage)
	r.refused(`{"form":0,"op":"hello"}`, codeBadMessage)
	r.refused(`not json`, codeBadMessage)
	r.refused(`{"form":1,"op":"sign","identity":"a"}`, codeBadMessage)
	r.refused(`{"form":1,"op":"make","identity":"a"}`+strings.Repeat(" ", longestMessage), codeBadMessage)
	// several messages in one stream are answered in order
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":1,"id":1,"op":"hello"}` + "\n\n" + `{"form":3,"id":2,"op":"hello"}` + "\n"))
	if _, err := r.h.serve(); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(r.out.String()), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], `"id":1`) || !strings.Contains(lines[1], `"code":"install_again"`) {
		t.Fatalf("stream: %q", lines)
	}
}

func TestEachRefusalAndCode(t *testing.T) {
	t.Run("chip busy gives try_again", func(t *testing.T) {
		r := newRig(t)
		r.chip.fail = refusal{codeTryAgain, sayTryAgain, "not now"}
		if a := r.refused(`{"form":1,"op":"make","identity":"a"}`, codeTryAgain); a["say"] != saysHere("The Mac's chip does not answer now: try again.") {
			t.Fatal(a)
		}
	})
	t.Run("a key the chip cannot use gives run_setup", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		write(t, filepath.Join(r.folder, "a", refFile), []byte("from another Mac"))
		if a := r.refused(`{"form":1,"op":"csr","identity":"a","name":"a"}`, codeRunSetup); a["say"] != saysHere("This key does not work on this Mac: run asyx setup.") {
			t.Fatal(a)
		}
		r.refused(`{"form":1,"op":"csr","identity":"b","name":"b"}`, codeNotInAsyx)
		_ = os.Mkdir(filepath.Join(r.folder, "b"), 0o700)
		r.refused(`{"form":1,"op":"csr","identity":"b","name":"b"}`, codeRunSetup)
	})
	t.Run("a helper too old gives install_again", func(t *testing.T) {
		newRig(t).refused(`{"form":9,"op":"make","identity":"a"}`, codeInstallAgain)
	})
	t.Run("no chip", func(t *testing.T) {
		r := newRig(t)
		r.chip.none = true
		r.refused(`{"form":1,"op":"make","identity":"a"}`, codeNoChip)
		if a := r.okay(`{"form":1,"op":"hello"}`); a["keys"] != "file" {
			t.Fatal(a)
		}
	})
	t.Run("a key there already", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		before, _ := os.ReadFile(filepath.Join(r.folder, "a", refFile))
		r.refused(`{"form":1,"op":"make","identity":"a"}`, codeKeyThere)
		after, _ := os.ReadFile(filepath.Join(r.folder, "a", refFile))
		if !bytes.Equal(before, after) || r.chip.made != 1 {
			t.Fatal("a second make replaced the key")
		}
	})
	t.Run("an identity outside the asyx folder", func(t *testing.T) {
		r := newRig(t)
		outside := t.TempDir()
		linkFolder(t, outside, filepath.Join(r.folder, "link"))
		for _, id := range []string{"", "..", "../x", "a/../../x", "/tmp/x", outside, filepath.ToSlash(outside), "./a", "a/", "a//b", "link", "link/x", `a\b`} {
			b, _ := json.Marshal(id)
			r.refused(`{"form":1,"op":"make","identity":`+string(b)+`}`, codeNotInAsyx)
		}
		if entries, _ := os.ReadDir(outside); len(entries) != 0 || r.chip.made != 0 {
			t.Fatal("wrote outside the asyx folder")
		}
		r.h.folder = filepath.Join(r.folder, "missing")
		r.refused(`{"form":1,"op":"make","identity":"a"}`, codeNotInAsyx)
	})
	t.Run("no certificate", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		r.refused(`{"form":1,"op":"connect","identity":"a","host":"`+iotHost+`"}`, codeNoCert)
	})
	t.Run("a certificate for another key", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		r.okay(`{"form":1,"op":"make","identity":"b"}`)
		r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"b","name":"b"}`)["csr"].(string))
		r.refused(`{"form":1,"op":"connect","identity":"a","host":"`+iotHost+`"}`, codeRunSetup)
	})
	t.Run("AWS IoT unreachable", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
		r.server.Close()
		r.server = nil
		a := r.refused(`{"form":1,"op":"connect","identity":"a","host":"`+iotHost+`"}`, codeUnreachable)
		if _, there := a["certificate"]; there || len(a) != 4 {
			t.Fatalf("a refused connection names a certificate: %v", a)
		}
	})
	// The code and the sentence stay those of any other server that cannot be reached; one field more names the date, and nothing else.
	for _, c := range []struct {
		name, says   string
		begins, ends time.Duration
	}{
		{"AWS IoT's certificate has ended", certificateEnded, -48 * time.Hour, -time.Hour},
		{"AWS IoT's certificate has not begun", certificateNotBegun, time.Hour, 48 * time.Hour},
	} {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t)
			r.begins, r.ends = c.begins, c.ends
			r.okay(`{"form":1,"op":"make","identity":"a"}`)
			r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
			want := map[string]any{"form": 1.0, "id": 7.0, "ok": false, "code": codeUnreachable, "say": sayUnreachable, "certificate": c.says}
			if a := r.ask(`{"form":1,"id":7,"op":"connect","identity":"a","host":"` + iotHost + `"}`); !reflect.DeepEqual(a, want) {
				t.Fatalf("want %v, got %v", want, a)
			}
			want["form"] = 2.0
			if a := r.inForm2(`{"form":2,"id":7,"op":"connect","identity":"a","host":"` + iotHost + `"}`); !reflect.DeepEqual(a, want) {
				t.Fatalf("want %v, got %v", want, a)
			}
		})
	}
	t.Run("a certificate refused for another reason names no date", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
		other, _ := newCA(t)
		write(t, filepath.Join(r.folder, "a", caFile), pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: other.Raw}))
		a := r.refused(`{"form":1,"op":"connect","identity":"a","host":"`+iotHost+`"}`, codeUnreachable)
		if _, there := a["certificate"]; there {
			t.Fatalf("an unknown root names a date: %v", a)
		}
	})
	t.Run("a name that is not plain", func(t *testing.T) {
		r := newRig(t)
		r.okay(`{"form":1,"op":"make","identity":"a"}`)
		r.refused(`{"form":1,"op":"csr","identity":"a","name":"a,O=Other"}`, codeBadMessage)
	})
	t.Run("every sentence is one sentence", func(t *testing.T) {
		for _, s := range []string{sayTryAgain, sayRunSetup, sayInstallAgain, sayTooOld, sayNoChip, sayKeysInFiles, sayNotAWSIoT, sayNotInAsyx, sayKeyThere, sayNoCert, sayUnreachable, sayBadMessage} {
			if !strings.HasSuffix(s, ".") || strings.Count(s, ". ") != 0 || strings.Count(s, ".") != 1 {
				t.Fatalf("not one sentence: %q", s)
			}
		}
	})
}

func TestFilesSetting(t *testing.T) {
	home := t.TempDir()
	none := func(string) string { return "" }
	if keysInFiles(none, home) {
		t.Fatal("set with nothing")
	}
	for _, v := range []string{"1", "yes"} {
		if !keysInFiles(func(k string) string { return map[string]string{filesVariable: v}[k] }, home) {
			t.Fatalf("%s=%s not seen", filesVariable, v)
		}
	}
	if keysInFiles(func(k string) string { return map[string]string{filesVariable: "0"}[k] }, home) {
		t.Fatal("0 is not the setting")
	}
	settings := filepath.Join(home, ".asyx-runtime", "settings.json")
	write(t, settings, []byte(`{"upgrades":"automatic","keys":"files"}`))
	if !keysInFiles(none, home) {
		t.Fatal(`"keys": "files" not seen`)
	}
	write(t, settings, []byte(`{"keys":"enclave"}`))
	if keysInFiles(none, home) {
		t.Fatal("another value is not the setting")
	}
	write(t, settings, []byte(`{"keys":"files"`))
	if keysInFiles(none, home) {
		t.Fatal("an unreadable file is not the setting")
	}

	r := newRig(t)
	r.h.files = true
	if a := r.refused(`{"form":1,"op":"make","identity":"a"}`, codeKeysInFiles); a["say"] != sayKeysInFiles {
		t.Fatal(a)
	}
	if a := r.okay(`{"form":1,"op":"hello"}`); a["keys"] != "file" {
		t.Fatal(a)
	}
	if r.chip.made != 0 {
		t.Fatal("a key was made in the chip while keys are kept in files")
	}
	if _, err := os.Stat(filepath.Join(r.folder, "a")); !os.IsNotExist(err) {
		t.Fatal("make wrote while keys are kept in files")
	}

	if asyxFolder(func(k string) string { return map[string]string{"ASYX_CONFIG_DIR": "/x"}[k] }, home) != "/x" || asyxFolder(none, home) != filepath.Join(home, ".asyx") {
		t.Fatal("asyx folder")
	}
}

// FORM.md is the message form libraries rely on: it names every code, every sentence and the files setting.
func TestFormIsWrittenDown(t *testing.T) {
	doc, err := os.ReadFile("FORM.md")
	if err != nil {
		t.Fatal(err)
	}
	text := string(doc)
	for _, s := range []string{codeTryAgain, codeRunSetup, codeInstallAgain, codeNoChip, codeKeysInFiles, codeNotAWSIoT, codeNotInAsyx, codeKeyThere,
		codeNoCert, codeUnreachable, codeBadMessage, sayTryAgain, sayRunSetup, sayInstallAgain, sayNoChip, sayKeysInFiles, sayNotAWSIoT,
		sayNotInAsyx, sayKeyThere, sayNoCert, sayUnreachable, sayBadMessage, strings.Replace(sayTooOld, "%d", "<form>", 1),
		"`certificate`", "`" + certificateEnded + "`", "`" + certificateNotBegun + "`", filesVariable, `"keys": "files"`, "~/.asyx-runtime/settings.json", refFile, `"form":1`} {
		if !strings.Contains(text, s) {
			t.Fatalf("FORM.md does not name %q", s)
		}
	}
}

// A server held to TLS 1.2 gets a client signature the chip can make: P-256 with SHA-256, the only scheme the helper offers.
func TestConnectOverTLS12(t *testing.T) {
	r := newRig(t)
	r.maxTLS = tls.VersionTLS12
	r.okay(`{"form":1,"op":"make","identity":"a"}`)
	r.issue("a", r.okay(`{"form":1,"op":"csr","identity":"a","name":"a"}`)["csr"].(string))
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":1,"op":"connect","identity":"a","host":"` + iotHost + `"}` + "\n"))
	conn, err := r.h.serve()
	if err != nil || conn == nil {
		t.Fatalf("connect: %v %s %s", err, r.out.String(), r.log.String())
	}
	defer conn.Close()
	if v := conn.ConnectionState().Version; v != tls.VersionTLS12 {
		t.Fatalf("version %x", v)
	}
	echo(t, conn)
}

// inForm2 sends one message line and gives the answer, which must be in form 2 as the message is.
func (r *rig) inForm2(line string) map[string]any {
	r.t.Helper()
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(line + "\n"))
	if _, err := r.h.serve(); err != nil {
		r.t.Fatal(err)
	}
	var a map[string]any
	if err := json.Unmarshal(r.out.Bytes(), &a); err != nil {
		r.t.Fatalf("not one answer line: %q", r.out.String())
	}
	if a["form"] != float64(2) {
		r.t.Fatalf("answer without form 2: %v", a)
	}
	return a
}

func signLine(identity string, digest []byte) string {
	return `{"form":2,"id":"s","op":"sign","identity":"` + identity + `","digest":"` + base64.StdEncoding.EncodeToString(digest) + `"}`
}

// madeKey makes the identity's key and gives its public half from the answer of make.
func (r *rig) madeKey(identity string) *ecdsa.PublicKey {
	r.t.Helper()
	block, _ := pem.Decode([]byte(r.okay(`{"form":1,"op":"make","identity":"` + identity + `"}`)["public_key"].(string)))
	key, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		r.t.Fatal(err)
	}
	return key.(*ecdsa.PublicKey)
}

// A signature over a digest of 32 bytes is by that identity's key and no other, over that digest and no other; the digest is signed as
// it is given. Any other digest is a bad message, and the answer still has the message's id.
func TestSignC1DigestOf32Bytes(t *testing.T) {
	r := newRig(t)
	a, b := r.madeKey("certs/a"), r.madeKey("b")
	digest := sha256.Sum256([]byte("a value the caller has"))
	got := r.inForm2(signLine("certs/a", digest[:]))
	if got["ok"] != true || got["id"] != "s" || len(got) != 4 {
		t.Fatalf("sign: %v", got)
	}
	signature, err := base64.StdEncoding.DecodeString(got["signature"].(string))
	if err != nil {
		t.Fatal(err)
	}
	other := sha256.Sum256([]byte("another value"))
	if !ecdsa.VerifyASN1(a, digest[:], signature) || ecdsa.VerifyASN1(b, digest[:], signature) || ecdsa.VerifyASN1(a, other[:], signature) {
		t.Fatal("the signature is not by the identity's key over the digest")
	}
	bad := map[string]string{"no digest": `{"form":2,"id":"s","op":"sign","identity":"b"}`}
	for _, n := range []int{0, 1, 20, 31, 33, 48, 64} {
		bad[strconv.Itoa(n)+" bytes"] = signLine("b", make([]byte, n))
	}
	for what, value := range map[string]string{"hex": `"` + hex.EncodeToString(digest[:]) + `"`, "not base64": `"***"`, "a number": `5`, "null": `null`, "a list": `[1]`} {
		bad[what] = `{"form":2,"id":"s","op":"sign","identity":"b","digest":` + value + `}`
	}
	for what, line := range bad {
		got := r.inForm2(line)
		if got["ok"] != false || got["code"] != codeBadMessage || got["say"] != sayBadMessage || got["id"] != "s" || got["signature"] != nil {
			t.Fatalf("%s: %v", what, got)
		}
	}
}

// busyInSign is a chip that opens a key and then does not answer when it is asked to sign.
type busyInSign struct{ *fakeChip }

func (c busyInSign) open(blob []byte) (crypto.Signer, error) {
	key, err := c.fakeChip.open(blob)
	return busyKey{key}, err
}

type busyKey struct{ crypto.Signer }

func (busyKey) Sign(io.Reader, []byte, crypto.SignerOpts) ([]byte, error) {
	return nil, refusal{codeTryAgain, sayTryAgain, "not now"}
}

// An identity with no key in the chip has a code and a sentence of its own. An identity that is not there, a key that does not work and
// a chip that does not answer have those they have for a certificate request.
func TestSignC2NoKeyInChip(t *testing.T) {
	r := newRig(t)
	digest := make([]byte, 32)
	write(t, filepath.Join(r.folder, "f", "private.pem.key"), []byte("a key kept in a file"))
	got := r.inForm2(signLine("f", digest))
	if got["ok"] != false || got["code"] != "no_key" || got["say"] != "This identity has no key in the chip." || got["id"] != "s" {
		t.Fatalf("no key: %v", got)
	}
	if strings.Count(sayNoKey, ".") != 1 || !strings.HasSuffix(sayNoKey, ".") {
		t.Fatalf("not one sentence: %q", sayNoKey)
	}
	if _, err := os.Stat(filepath.Join(r.folder, "f", refFile)); !os.IsNotExist(err) || r.chip.made != 0 {
		t.Fatal("sign made a key")
	}
	for _, id := range []string{"missing", "../f", ""} {
		if got := r.inForm2(signLine(id, digest)); got["code"] != codeNotInAsyx {
			t.Fatalf("%q: %v", id, got)
		}
	}
	r.madeKey("a")
	r.chip.fail = refusal{codeTryAgain, sayTryAgain, "not now"}
	if got := r.inForm2(signLine("a", digest)); got["code"] != codeTryAgain {
		t.Fatalf("busy: %v", got)
	}
	r.chip.fail = nil
	r.h.chip = busyInSign{r.chip}
	if got := r.inForm2(signLine("a", digest)); got["code"] != codeTryAgain || got["say"] != sayTryAgain || got["signature"] != nil {
		t.Fatalf("busy during the signature: %v", got)
	}
	r.h.chip = r.chip
	write(t, filepath.Join(r.folder, "a", refFile), []byte("from another Mac"))
	if got := r.inForm2(signLine("a", digest)); got["code"] != codeRunSetup {
		t.Fatalf("another Mac's key: %v", got)
	}
}

// make, csr and connect do in form 2 what they do in form 1, and a message of form 1 is not refused for a field that only sign reads.
func TestSignC3OtherOperationsAsBefore(t *testing.T) {
	r := newRig(t)
	if a := r.inForm2(`{"form":2,"op":"make","identity":"a"}`); a["ok"] != true || a["key_storage"] != "enclave" || !strings.Contains(a["public_key"].(string), "PUBLIC KEY") {
		t.Fatalf("make: %v", a)
	}
	if a := r.inForm2(`{"form":2,"op":"make","identity":"a"}`); a["code"] != codeKeyThere {
		t.Fatalf("make again: %v", a)
	}
	csr := r.inForm2(`{"form":2,"op":"csr","identity":"a","name":"a"}`)
	if csr["ok"] != true {
		t.Fatalf("csr: %v", csr)
	}
	r.issue("a", csr["csr"].(string))
	if a := r.inForm2(`{"form":2,"op":"connect","identity":"a","host":"localhost"}`); a["code"] != codeNotAWSIoT || len(r.dialed) != 0 {
		t.Fatalf("another host: %v", a)
	}
	r.out.Reset()
	r.h.in = bufio.NewReader(strings.NewReader(`{"form":2,"op":"connect","identity":"a","host":"` + iotHost + `"}` + "\n"))
	conn, err := r.h.serve()
	if err != nil || conn == nil {
		t.Fatalf("connect: %v %s", err, r.out.String())
	}
	defer conn.Close()
	if !strings.Contains(r.out.String(), `"form":2`) {
		t.Fatalf("connect: %s", r.out.String())
	}
	echo(t, conn)
	r.okay(`{"form":1,"op":"csr","identity":"a","name":"a","digest":5}`)
	// a certificate request for an identity with no key keeps its own code
	_ = os.Mkdir(filepath.Join(r.folder, "b"), 0o700)
	r.refused(`{"form":1,"op":"csr","identity":"b","name":"b"}`, codeRunSetup)
}

// No answer of sign, given or refused, and nothing the helper logs holds the key's bytes.
func TestSignC4NoKeyBytes(t *testing.T) {
	r := newRig(t)
	r.madeKey("a")
	var said bytes.Buffer
	for _, line := range []string{signLine("a", make([]byte, 32)), signLine("a", make([]byte, 31)), signLine("b", make([]byte, 32)),
		`{"form":2,"op":"export","identity":"a"}`, `{"form":2,"op":"key","identity":"a"}`} {
		r.inForm2(line)
		said.Write(r.out.Bytes())
	}
	said.Write(r.log.Bytes())
	blob := r.chip.blobs[0]
	for _, b := range []string{string(blob), hex.EncodeToString(blob), base64.StdEncoding.EncodeToString(blob), base64.RawURLEncoding.EncodeToString(blob), "PRIVATE KEY"} {
		if strings.Contains(said.String(), b) {
			t.Fatal("an answer holds the key's bytes")
		}
	}
}

func TestSignC5Forms(t *testing.T) {
	r := newRig(t)
	if a := r.inForm2(`{"form":2,"id":1,"op":"hello"}`); a["ok"] != true || a["id"] != float64(1) || a["keys"] != "enclave" || !reflect.DeepEqual(a["forms"], []any{1.0, 2.0}) {
		t.Fatalf("hello in form 2: %v", a)
	}
	if a := r.okay(`{"form":1,"op":"hello"}`); !reflect.DeepEqual(a["forms"], []any{1.0}) {
		t.Fatalf("hello in form 1: %v", a)
	}
	r.madeKey("a")
	r.refused(strings.Replace(signLine("a", make([]byte, 32)), `"form":2`, `"form":1`, 1), codeBadMessage)
	for _, f := range []string{"3", "4", "99"} {
		a := r.refused(strings.Replace(signLine("a", make([]byte, 32)), `"form":2`, `"form":`+f, 1), codeInstallAgain)
		if a["say"] != "This asyx key helper is too old for message form "+f+": install asyx again." {
			t.Fatalf("form %s: %v", f, a)
		}
	}
	if a := r.inForm2(`{"form":2,"op":"export"}`); a["code"] != codeBadMessage {
		t.Fatalf("an operation that is not there: %v", a)
	}
	form, _ := os.ReadFile("FORM.md")
	for _, s := range []string{"## Message form 2", "| `sign` | `identity`, `digest` | `signature` |", "| `" + codeNoKey + "` | " + sayNoKey + " |", `"form":2`, "`[1,2]`"} {
		if !strings.Contains(string(form), s) {
			t.Fatalf("FORM.md does not name %q", s)
		}
	}
	readme, _ := os.ReadFile("README.md")
	for _, s := range []string{"signs a SHA-256 digest", "message form 2", "`" + codeNoKey + "`"} {
		if !strings.Contains(string(readme), s) {
			t.Fatalf("README.md does not name %q", s)
		}
	}
}
