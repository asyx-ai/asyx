// The asyx key helper: for an identity in the asyx folder it makes a P-256 key in the computer's own chip (a Mac's Secure Enclave, a
// Windows computer's TPM 2.0), signs a certificate request with it, opens TLS to AWS IoT with it, and signs a given SHA-256 digest with it. It does these four things and nothing else. Libraries
// start it as a child and talk to it over its standard input and output in the message form of FORM.md. No answer carries the bytes of a
// private key: the key never leaves the chip, and its locked reference stays in the identity's folder.
package main

import (
	"bufio"
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// version is set by build.sh.
var version = "dev"

// The files of an identity's folder that the helper reads or writes. The key's reference is a file of its own; the helper never writes
// private.pem.key, where a key kept in a file lives.
const (
	refFile  = "enclave-key.ref"
	certFile = "device.pem.crt"
	caFile   = "AmazonRootCA1.pem"
)

var iotEndpoint = regexp.MustCompile(`^[a-z0-9-]+\.iot\.[a-z0-9-]+\.amazonaws\.com$`)

// dialer opens the TCP connection under the TLS one. Tests give one that reaches a local server.
type dialer func(ctx context.Context, network, address string) (net.Conn, error)

type helper struct {
	folder string // the asyx folder; identities are folders in it
	files  bool   // keys are kept in files
	chip   chip
	dial   dialer
	in     *bufio.Reader
	out    io.Writer
	log    io.Writer
}

type request struct {
	Form     int             `json:"form"`
	ID       json.RawMessage `json:"id"`
	Op       string          `json:"op"`
	Identity string          `json:"identity"`
	Name     string          `json:"name"`
	Host     string          `json:"host"`
	Port     int             `json:"port"`
	Digest   json.RawMessage `json:"digest"` // read by sign alone, so that no other message is refused for it
}

const longestMessage = 64 << 10

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--version" {
		fmt.Println("asyx-keys " + version + ", message form " + strconv.Itoa(form))
		return
	}
	if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "asyx-keys is started by asyx and talks over its standard input and output (FORM.md); it takes no arguments but --version.")
		os.Exit(2)
	}
	home, _ := os.UserHomeDir()
	h := &helper{
		folder: asyxFolder(os.Getenv, home),
		files:  keysInFiles(os.Getenv, home),
		chip:   theChip,
		dial:   (&net.Dialer{Timeout: 15 * time.Second}).DialContext,
		in:     bufio.NewReaderSize(os.Stdin, longestMessage),
		out:    os.Stdout,
		log:    os.Stderr,
	}
	conn, err := h.serve()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if conn != nil {
		h.carry(conn, os.Stdin, os.Stdout)
	}
}

// serve answers one message after another until the input ends or a connect succeeds; then it gives the connection, whose bytes the
// rest of the stream carries.
func (h *helper) serve() (*tls.Conn, error) {
	for {
		line, err := h.in.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			for errors.Is(err, bufio.ErrBufferFull) {
				_, err = h.in.ReadSlice('\n')
			}
			h.refuse(1, nil, refusal{codeBadMessage, sayBadMessage, "the message is longer than 64 KiB"})
			continue
		}
		if len(strings.TrimSpace(string(line))) == 0 {
			if err != nil {
				return nil, nil
			}
			continue
		}
		var r request
		if e := json.Unmarshal(line, &r); e != nil {
			h.refuse(1, nil, refusal{codeBadMessage, sayBadMessage, e.Error()})
		} else if conn := h.handle(r); conn != nil {
			return conn, nil
		}
		if err != nil {
			return nil, nil
		}
	}
}

// handle answers a message in the message's own form. What is in no form the helper speaks is refused in form 1, which every library reads.
func (h *helper) handle(r request) *tls.Conn {
	switch {
	case r.Form > form:
		h.refuse(1, r.ID, tooOld(r.Form))
		return nil
	case r.Form < 1:
		h.refuse(1, r.ID, refusal{codeBadMessage, sayBadMessage, "no message form " + strconv.Itoa(r.Form)})
		return nil
	}
	switch r.Op {
	case "hello":
		keys := "enclave"
		if h.files || !h.chip.available() {
			keys = "file"
		}
		forms := []int{} // up to the form that was asked in: a library of form 1 is told of form 1 alone
		for f := 1; f <= r.Form; f++ {
			forms = append(forms, f)
		}
		h.send(r.Form, r.ID, map[string]any{"forms": forms, "version": version, "keys": keys})
	case "make":
		if public, err := h.make(r.Identity); err != nil {
			h.refuse(r.Form, r.ID, err)
		} else {
			h.send(r.Form, r.ID, map[string]any{"public_key": public, "key_storage": "enclave"})
		}
	case "csr":
		if csr, err := h.csr(r.Identity, r.Name); err != nil {
			h.refuse(r.Form, r.ID, err)
		} else {
			h.send(r.Form, r.ID, map[string]any{"csr": csr})
		}
	case "connect":
		conn, err := h.connect(r.Identity, r.Host, r.Port)
		if err != nil {
			h.refuse(r.Form, r.ID, err)
			return nil
		}
		h.send(r.Form, r.ID, map[string]any{"connected": conn.ConnectionState().ServerName, "tls": tls.VersionName(conn.ConnectionState().Version)})
		return conn
	case "sign":
		if r.Form < signForm {
			h.refuse(r.Form, r.ID, noOperation(r.Op))
		} else if signature, err := h.sign(r.Identity, r.Digest); err != nil {
			h.refuse(r.Form, r.ID, err)
		} else {
			h.send(r.Form, r.ID, map[string]any{"signature": signature})
		}
	default:
		h.refuse(r.Form, r.ID, noOperation(r.Op))
	}
	return nil
}

func noOperation(op string) refusal {
	return refusal{codeBadMessage, sayBadMessage, "no operation " + strconv.Quote(op)}
}

func (h *helper) send(in int, id json.RawMessage, fields map[string]any) {
	fields["form"], fields["ok"] = in, true
	if len(id) > 0 {
		fields["id"] = id
	}
	b, _ := json.Marshal(fields)
	_, _ = h.out.Write(append(b, '\n'))
}

func (h *helper) refuse(in int, id json.RawMessage, err error) {
	var r refusal
	if !errors.As(err, &r) {
		r = refusal{codeRunSetup, sayRunSetup, err.Error()}
	}
	fields := map[string]any{"form": in, "ok": false, "code": r.code, "say": r.say}
	var c refusedCertificate
	if errors.As(err, &c) {
		fields["certificate"] = c.dates
	}
	if len(id) > 0 {
		fields["id"] = id
	}
	b, _ := json.Marshal(fields)
	_, _ = h.out.Write(append(b, '\n'))
	if r.why != "" && h.log != nil {
		fmt.Fprintln(h.log, "asyx-keys: "+r.Error())
	}
}

// identity gives the folder of an identity: a clean relative path in the asyx folder, which stays in it after links are followed. Its
// parts are divided by "/" on every system; what the system would read as another path is refused (IsLocal, oddPart).
func (h *helper) identity(name string, create bool) (string, error) {
	refuse := func(why string) (string, error) { return "", refusal{codeNotInAsyx, sayNotInAsyx, why} }
	if h.folder == "" {
		return refuse("there is no home folder")
	}
	if name == "" || len(name) > 255 || path.IsAbs(name) || path.Clean(name) != name || !filepath.IsLocal(name) || strings.ContainsAny(name, "\\\x00") {
		return refuse("not a clean relative path: " + strconv.Quote(name))
	}
	for _, part := range strings.Split(name, "/") {
		if part == ".." || part == "." || oddPart(part) {
			return refuse("not a clean relative path: " + strconv.Quote(name))
		}
	}
	root, err := realPath(h.folder)
	if err != nil {
		return refuse("the asyx folder is not there")
	}
	inside := func(real string) bool {
		rel, err := filepath.Rel(root, real)
		return err == nil && filepath.IsLocal(rel)
	}
	dir := filepath.Join(h.folder, filepath.FromSlash(name))
	if create {
		// the deepest folder that is there already must be in the asyx folder before anything is made under it
		there := dir
		for {
			if _, err := os.Lstat(there); err == nil || there == h.folder {
				break
			}
			there = filepath.Dir(there)
		}
		if real, err := realPath(there); err != nil || !inside(real) {
			return refuse("the identity's folder is outside the asyx folder")
		}
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return refuse(err.Error())
		}
	}
	real, err := realPath(dir)
	if err != nil {
		return refuse("the identity's folder is not there")
	}
	if !inside(real) || real == root {
		return refuse("the identity's folder is outside the asyx folder")
	}
	return real, nil
}

// make makes a key in the chip and writes its locked reference beside the identity's certificate, readable by this user alone.
func (h *helper) make(name string) (string, error) {
	if h.files {
		return "", refusal{codeKeysInFiles, sayKeysInFiles, ""}
	}
	if !h.chip.available() {
		return "", refusal{codeNoChip, sayNoChip, ""}
	}
	dir, err := h.identity(name, true)
	if err != nil {
		return "", err
	}
	ref := filepath.Join(dir, refFile)
	if _, err := os.Lstat(ref); err == nil {
		return "", refusal{codeKeyThere, sayKeyThere, ""}
	}
	blob, err := h.chip.make()
	if err != nil {
		return "", err
	}
	signer, err := h.chip.open(blob)
	if err != nil {
		return "", err
	}
	f, err := os.OpenFile(ref, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		if os.IsExist(err) {
			return "", refusal{codeKeyThere, sayKeyThere, ""}
		}
		return "", refusal{codeRunSetup, sayRunSetup, err.Error()}
	}
	_, werr := f.Write(blob)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr == nil {
		werr = os.Chmod(ref, 0o600) // on Windows the access list of the person's folder holds, which the file takes over
	}
	if werr != nil {
		_ = os.Remove(ref)
		return "", refusal{codeRunSetup, sayRunSetup, werr.Error()}
	}
	return publicPEM(signer.Public())
}

func publicPEM(key crypto.PublicKey) (string, error) {
	der, err := x509.MarshalPKIXPublicKey(key)
	if err != nil {
		return "", err
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})), nil
}

// key opens the identity's key in the chip from its reference file.
func (h *helper) key(dir string) (crypto.Signer, error) {
	blob, err := os.ReadFile(filepath.Join(dir, refFile))
	if err != nil {
		return nil, refusal{codeRunSetup, sayRunSetup, "this identity has no key in the chip"}
	}
	return h.chip.open(blob)
}

var plainName = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)

// csr signs a certificate request for the identity's key, with the name AWS IoT will know the thing by.
func (h *helper) csr(name, common string) (string, error) {
	dir, err := h.identity(name, false)
	if err != nil {
		return "", err
	}
	if !plainName.MatchString(common) {
		return "", refusal{codeBadMessage, sayBadMessage, "the name is not plain: " + strconv.Quote(common)}
	}
	key, err := h.key(dir)
	if err != nil {
		return "", err
	}
	var failed error
	der, err := x509.CreateCertificateRequest(rand.Reader, &x509.CertificateRequest{
		Subject:            pkix.Name{CommonName: common, Organization: []string{"Asyx"}},
		SignatureAlgorithm: x509.ECDSAWithSHA256,
	}, watched{key, &failed})
	if err != nil {
		return "", firstOf(failed, err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE REQUEST", Bytes: der})), nil
}

// sign signs a given SHA-256 digest with the identity's key: the digest comes in base64, the signature goes back as DER in base64.
func (h *helper) sign(name string, given json.RawMessage) (string, error) {
	var text string
	if err := json.Unmarshal(given, &text); err != nil {
		return "", refusal{codeBadMessage, sayBadMessage, "the digest is not a string"}
	}
	digest, err := base64.StdEncoding.DecodeString(text)
	if err != nil || len(digest) != crypto.SHA256.Size() {
		return "", refusal{codeBadMessage, sayBadMessage, "the digest is not 32 bytes in base64"}
	}
	dir, err := h.identity(name, false)
	if err != nil {
		return "", err
	}
	if _, err := os.Lstat(filepath.Join(dir, refFile)); os.IsNotExist(err) {
		return "", refusal{codeNoKey, sayNoKey, ""}
	}
	key, err := h.key(dir)
	if err != nil {
		return "", err
	}
	signature, err := key.Sign(rand.Reader, digest, crypto.SHA256)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(signature), nil
}

// watched keeps the chip's own refusal, which the TLS and x509 packages would otherwise wrap into an error of theirs.
type watched struct {
	crypto.Signer
	failed *error
}

func (w watched) Sign(r io.Reader, digest []byte, opts crypto.SignerOpts) ([]byte, error) {
	sig, err := w.Signer.Sign(r, digest, opts)
	if err != nil {
		*w.failed = err
	}
	return sig, err
}

func firstOf(chipErr, err error) error {
	if chipErr != nil {
		return chipErr
	}
	return err
}

// connect opens TLS to an AWS IoT endpoint as the identity: its certificate, its key in the chip, and Amazon's root certificate.
func (h *helper) connect(name, host string, port int) (*tls.Conn, error) {
	if port == 0 {
		port = 443
	}
	if !iotEndpoint.MatchString(host) || (port != 443 && port != 8883) {
		return nil, refusal{codeNotAWSIoT, sayNotAWSIoT, fmt.Sprintf("%q port %d", host, port)}
	}
	dir, err := h.identity(name, false)
	if err != nil {
		return nil, err
	}
	certPEM, err := os.ReadFile(filepath.Join(dir, certFile))
	if err != nil {
		return nil, refusal{codeNoCert, sayNoCert, ""}
	}
	block, _ := pem.Decode(certPEM)
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, refusal{codeNoCert, sayNoCert, "no certificate in " + certFile}
	}
	caPEM, err := os.ReadFile(filepath.Join(dir, caFile))
	pool := x509.NewCertPool()
	if err != nil || !pool.AppendCertsFromPEM(caPEM) {
		return nil, refusal{codeNoCert, sayNoCert, "no root certificate in " + caFile}
	}
	key, err := h.key(dir)
	if err != nil {
		return nil, err
	}
	if cert, err := x509.ParseCertificate(block.Bytes); err != nil || !samePublic(cert.PublicKey, key.Public()) {
		return nil, refusal{codeRunSetup, sayRunSetup, "the certificate is not for the key in the chip"}
	}
	var failed error
	config := &tls.Config{
		// The chip signs SHA-256 only, so TLS 1.2 is told so: a server that would rather have SHA-384 still gets P-256 with SHA-256
		Certificates: []tls.Certificate{{Certificate: [][]byte{block.Bytes}, PrivateKey: watched{key, &failed},
			SupportedSignatureAlgorithms: []tls.SignatureScheme{tls.ECDSAWithP256AndSHA256}}},
		RootCAs: pool, ServerName: host, MinVersion: tls.VersionTLS12,
	}
	if port == 443 {
		config.NextProtos = []string{"x-amzn-mqtt-ca"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	raw, err := h.dial(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return nil, refusal{codeUnreachable, sayUnreachable, err.Error()}
	}
	conn := tls.Client(raw, config)
	if err := conn.HandshakeContext(ctx); err != nil {
		_ = raw.Close()
		if failed != nil {
			return nil, failed
		}
		no := refusal{codeUnreachable, sayUnreachable, err.Error()}
		if dates := refusedForDates(err, time.Now()); dates != "" {
			return nil, refusedCertificate{no, dates}
		}
		return nil, no
	}
	return conn, nil
}

// refusedForDates says, of a TLS connection that failed, whether the server's certificate was refused because it has ended or has not
// begun by this computer's clock; "" for every other failure.
func refusedForDates(err error, now time.Time) string {
	var invalid x509.CertificateInvalidError
	if !errors.As(err, &invalid) || invalid.Reason != x509.Expired || invalid.Cert == nil {
		return ""
	}
	if now.Before(invalid.Cert.NotBefore) {
		return certificateNotBegun
	}
	return certificateEnded
}

func samePublic(a, b crypto.PublicKey) bool {
	x, ok := a.(*ecdsa.PublicKey)
	return ok && x.Equal(b)
}

// carry passes the bytes of the stream to the connection and back, until either side ends.
func (h *helper) carry(conn *tls.Conn, in io.Reader, out io.Writer) {
	defer conn.Close()
	done := make(chan struct{}, 2)
	go func() {
		if n := h.in.Buffered(); n > 0 {
			b, _ := h.in.Peek(n)
			_, _ = conn.Write(b)
		}
		_, _ = io.Copy(conn, in)
		_ = conn.CloseWrite()
		done <- struct{}{}
	}()
	go func() { _, _ = io.Copy(out, conn); done <- struct{}{} }()
	<-done
}
