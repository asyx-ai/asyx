package agent

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"asyx.ai/agent/internal/broker"
)

// The key helper of these tests is this test program, started again as the helper: it speaks message form 1 of
// clients/asyx-keys/FORM.md on its input and output, and behind an accepted connect it hands the stream to the test, which opens the
// TLS connection to the test broker with the key behind the reference, as the real helper does with the key in the chip. No test
// makes a key in any chip.

// helperDoes is what the helper does in a case of keys-in-chip.json.
type helperDoes struct {
	Connect string // its refusal of connect
	Is      string // "missing" or "ends before hello"
	Forms   []int  // what its hello lists; nil: [1]
	Started *bool  // false: it must not be started
}

func TestMain(m *testing.M) {
	if os.Getenv("GO_TEST_KEY_HELPER") == "1" {
		standInHelper()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// standInHelper is the helper's side.
func standInHelper() {
	var does helperDoes
	json.Unmarshal([]byte(os.Getenv("HELPER_DOES")), &does)
	logged, _ := os.OpenFile(os.Getenv("HELPER_LOG"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if does.Is == "ends before hello" {
		return
	}
	in := bufio.NewReader(os.Stdin)
	for {
		line, err := in.ReadBytes('\n')
		if err != nil {
			return
		}
		var m struct {
			ID                 int
			Op, Identity, Host string
			Port               int
		}
		json.Unmarshal(line, &m)
		if logged != nil {
			logged.Write(line)
		}
		answer := func(a map[string]any) {
			a["form"], a["id"] = 1, m.ID
			text, _ := json.Marshal(a)
			os.Stdout.Write(append(text, '\n'))
		}
		switch m.Op {
		case "hello":
			answer(map[string]any{"ok": true, "forms": cmpForms(does.Forms), "version": "test", "keys": "enclave"})
		case "connect":
			dir := filepath.Join(os.Getenv("ASYX_CONFIG_DIR"), m.Identity)
			if _, err := os.ReadFile(filepath.Join(dir, refFile)); err != nil {
				answer(map[string]any{"ok": false, "code": "run_setup", "say": "This key does not work on this Mac: run asyx setup."})
				continue
			}
			if does.Connect != "" {
				answer(map[string]any{"ok": false, "code": does.Connect, "say": does.Connect})
				continue
			}
			relay, err := net.Dial("tcp", os.Getenv("HELPER_RELAY"))
			if err != nil {
				answer(map[string]any{"ok": false, "code": "unreachable", "say": "AWS IoT cannot be reached now: try again."})
				continue
			}
			relay.Write([]byte(dir + "\n"))
			answer(map[string]any{"ok": true, "connected": true, "tls": "1.3"})
			go func() { io.Copy(relay, in); relay.(*net.TCPConn).CloseWrite() }()
			io.Copy(os.Stdout, relay)
			return
		default:
			answer(map[string]any{"ok": false, "code": "bad_message", "say": "The asyx key helper did not understand the message."})
		}
	}
}

func cmpForms(forms []int) []int {
	if forms == nil {
		return []int{1}
	}
	return forms
}

// withHelper makes this test program the helper for the test, as the case says, and gives the file of what it was asked.
func withHelper(t *testing.T, b *broker.Broker, does helperDoes) (log string) {
	t.Helper()
	log = filepath.Join(t.TempDir(), "helper.log")
	self, _ := os.Executable()
	if does.Is == "missing" {
		self = filepath.Join(t.TempDir(), "no-helper")
	}
	t.Setenv("ASYX_KEYS_HELPER", self)
	t.Setenv("GO_TEST_KEY_HELPER", "1")
	t.Setenv("HELPER_LOG", log)
	text, _ := json.Marshal(does)
	t.Setenv("HELPER_DOES", string(text))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	t.Setenv("HELPER_RELAY", listener.Addr().String())
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go relayed(b, conn)
		}
	}()
	return log
}

// relayed opens the TLS connection that the helper hands over, with the key behind the identity's reference.
func relayed(b *broker.Broker, conn net.Conn) {
	defer conn.Close()
	in := bufio.NewReader(conn)
	line, err := in.ReadString('\n')
	if err != nil {
		return
	}
	dir := strings.TrimSuffix(line, "\n")
	read := func(name string) []byte { text, _ := os.ReadFile(filepath.Join(dir, name)); return text }
	pair, err := tls.X509KeyPair(read("device.pem.crt"), read(refFile))
	if err != nil {
		return
	}
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM(read("AmazonRootCA1.pem"))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	raw, err := b.Dial(ctx, "tcp", broker.Endpoint+":443")
	if err != nil {
		return
	}
	secured := tls.Client(raw, &tls.Config{ServerName: broker.Endpoint, RootCAs: roots, NextProtos: []string{"x-amzn-mqtt-ca"},
		GetClientCertificate: func(*tls.CertificateRequestInfo) (*tls.Certificate, error) { return &pair, nil }})
	defer secured.Close()
	if secured.HandshakeContext(ctx) != nil {
		return
	}
	go func() { io.Copy(secured, in); secured.CloseWrite() }()
	io.Copy(conn, secured)
}

// asked reads what the helper was asked.
func asked(t *testing.T, log string) (ops []string) {
	text, _ := os.ReadFile(log)
	for _, line := range strings.Split(strings.TrimSpace(string(text)), "\n") {
		var m struct{ Op string }
		if json.Unmarshal([]byte(line), &m) == nil && m.Op != "" {
			ops = append(ops, m.Op)
		}
	}
	return ops
}

// keysInChip plays a case of keys-in-chip.json: the identity of identity.json, with its key in the chip, and the helper as it says.
func keysInChip(t *testing.T, b *broker.Broker, who wholeIdentity, k shared) (log string) {
	t.Setenv("ASYX_KEYS", "") // the case says the setting, whatever the test runs with
	for name, value := range k.Setting {
		t.Setenv(name, value)
	}
	var does helperDoes
	if k.Helper != nil {
		does = *k.Helper
	}
	log = withHelper(t, b, does)
	c := &Client{Home: home(t, b, who, k.Change), Dial: b.Dial, WaitForAgents: -1}
	c.now = goesOn(k.Time)
	s := k.step
	s.connected(t, b, c, who.ID)
	ops := asked(t, log)
	switch {
	case does.Started != nil && !*does.Started:
		if len(ops) != 0 {
			t.Errorf("the helper was asked %v; it must not be started", ops)
		}
	case does.Is == "":
		if len(ops) == 0 || ops[0] != "hello" {
			t.Errorf("the helper was asked %v; hello comes first", ops)
		}
	}
	return log
}

// connects says how often the helper was asked to connect.
func connects(t *testing.T, log string) (n int) {
	for _, op := range asked(t, log) {
		if op == "connect" {
			n++
		}
	}
	return n
}

// appKeyPlace plays a case of app-key-place.json: the form of an app's key, or the moments while its key goes to the other place. The
// test broker takes only a connection whose key belongs to its certificate.
func appKeyPlace(t *testing.T, b *broker.Broker, who wholeIdentity, k shared) {
	if k.Steps == nil {
		log := keysInChip(t, b, who, k)
		if want := k.Expect.Through == "helper"; want != (connects(t, log) == 1) {
			t.Errorf("the helper connected %d times; want %q", connects(t, log), k.Expect.Through)
		}
		return
	}
	t.Setenv("ASYX_KEYS", "")
	renewal(t, b, who, k, withHelper(t, b, helperDoes{}))
}

// TestAgentKeyInChip: AgentToken with an agent's key in the chip goes through the helper, a child on its input and output: it renews
// the token through the helper when the held one is due, reads no key, writes no file, and opens no socket file.
func TestAgentKeyInChip(t *testing.T) {
	t.Setenv("ASYX_KEYS", "")
	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	who := whole.Whole["agent"]
	log := withHelper(t, b, helperDoes{})
	homeDir := home(t, b, who, json.RawMessage(`{"private.pem.key": null, "enclave-key.ref": {"key": "own"}}`))
	dir := filepath.Join(homeDir, ".asyx", who.Folder)
	if keyPlace(who.ID, dir) != "enclave" || keyPlace("app_0A1B2C3D4E5F", dir) != "file" || keyPlace(who.ID) != "file" {
		t.Fatal("keyPlace does not say the chip for the agent's folder alone")
	}
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	tokens := 0
	b.Next = func() broker.Step {
		tokens++
		n := tokens
		return broker.Step{Answers: func(q broker.Question) []broker.Answer {
			data := map[string]any{"op": "agent_token", "ok": true, "agentId": who.ID, "appId": "app_0A1B2C3D4E5F", "token": "token " + string(rune('0'+n)),
				"expiresAt": at.Add(12 * time.Hour).Format(time.RFC3339), "renewAt": at.Add(6 * time.Hour).Format(time.RFC3339)}
			payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": data})
			return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
		}}
	}
	before := everyFile(t, homeDir)
	now := at
	c := &Client{Home: homeDir, Dial: func(context.Context, string, string) (net.Conn, error) {
		t.Error("a key in the chip is never dialled by this module")
		return nil, errLost
	}, WaitForAgents: -1, now: func() time.Time { return now }}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	first, err := c.AgentToken(ctx, who.ID)
	if err != nil || first.Token != "token 1" {
		t.Fatalf("the first token: %+v, %v", first, err)
	}
	held, _ := c.AgentToken(ctx, who.ID)
	if held.Token != "token 1" || tokens != 1 {
		t.Fatalf("the held token is given again: %+v after %d", held, tokens)
	}
	now = at.Add(7 * time.Hour) // past renewAt: a new token, through the helper again
	renewed, err := c.AgentToken(ctx, who.ID)
	if err != nil || renewed.Token != "token 2" || tokens != 2 {
		t.Fatalf("the renewed token: %+v, %v after %d", renewed, err, tokens)
	}
	if got := strings.Join(asked(t, log), " "); got != "hello connect hello connect" {
		t.Errorf("the helper was asked %q", got)
	}
	seen, _, _ := b.Seen()
	for _, s := range seen {
		if s.ClientID != who.ID {
			t.Errorf("the broker saw %q", s.ClientID)
		}
	}
	for i := 0; i < 200 && b.Open() > 0; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	after := everyFile(t, homeDir)
	if len(after) != len(before) {
		t.Error("a file was made or removed")
	}
	for name, was := range before {
		if after[name] != was {
			t.Errorf("%s changed", name)
		}
	}
	// the source: the helper is a child on pipes, with no socket file, and only helper.go starts it
	files, _ := filepath.Glob("*.go")
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		text, _ := os.ReadFile(f)
		if strings.Contains(string(text), `"unix"`) || strings.Contains(string(text), "net.Listen") {
			t.Errorf("%s opens a socket file", f)
		}
		if f != "helper.go" && (strings.Contains(string(text), "os/exec") || strings.Contains(string(text), "ASYX_KEYS_HELPER")) {
			t.Errorf("%s starts the helper", f)
		}
	}
}

// TestNpmHelperRecord: with no install-script asyx, the module finds the helper of an asyx from npm where
// keys-helper.json in the asyx folder says it is, and uses the agent's key in the chip through it; a record naming a place that is
// not npm's helper package is not followed; a recorded helper that is gone gives key_reinstall_asyx; the install script's place,
// when its helper is there, comes first.
func TestNpmHelperRecord(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("the helper of an asyx from npm is on a Mac only")
	}
	t.Setenv("ASYX_KEYS", "")
	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	who := whole.Whole["agent"]
	log := withHelper(t, b, helperDoes{})
	self := os.Getenv("ASYX_KEYS_HELPER")
	t.Setenv("ASYX_KEYS_HELPER", "")
	os.Unsetenv("ASYX_KEYS_HELPER") // no stand-in named: the module finds the helper itself
	homeDir := home(t, b, who, json.RawMessage(`{"private.pem.key": null, "enclave-key.ref": {"key": "own"}}`))
	folder := filepath.Join(homeDir, ".asyx")
	npm := filepath.Join(t.TempDir(), "lib", "node_modules", "@asyx", "keys-darwin-arm64", "libexec", "asyx-keys")
	if err := os.MkdirAll(filepath.Dir(npm), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(self, npm); err != nil {
		t.Fatal(err)
	}
	record := func(place string) {
		text, _ := json.Marshal(map[string]string{"helper": place})
		if err := os.WriteFile(filepath.Join(folder, helperRecord), text, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	b.Next = func() broker.Step {
		return broker.Step{Answers: func(q broker.Question) []broker.Answer {
			data := map[string]any{"op": "agent_token", "ok": true, "agentId": who.ID, "appId": "app_0A1B2C3D4E5F", "token": "token",
				"expiresAt": at.Add(12 * time.Hour).Format(time.RFC3339), "renewAt": at.Add(6 * time.Hour).Format(time.RFC3339)}
			payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": data})
			return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
		}}
	}
	token := func() (AgentToken, error) {
		c := &Client{Home: homeDir, WaitForAgents: -1, now: func() time.Time { return at }}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		return c.AgentToken(ctx, who.ID)
	}
	reinstall := func(err error) bool {
		var e *Error
		return errors.As(err, &e) && e.Code == CodeKeyReinstallAsyx
	}
	if _, err := token(); !reinstall(err) {
		t.Fatalf("with no helper anywhere: %v, not key_reinstall_asyx", err)
	}
	record(npm)
	got, err := token()
	if err != nil || got.Token != "token" {
		t.Fatalf("through the recorded npm helper: %+v, %v", got, err)
	}
	if ops := strings.Join(asked(t, log), " "); ops != "hello connect" {
		t.Errorf("the npm helper was asked %q", ops)
	}
	if helperPath(homeDir, folder) != npm {
		t.Errorf("helperPath gives %q, not the recorded npm helper", helperPath(homeDir, folder))
	}
	record(self) // a place that is not npm's helper package
	if helperPath(homeDir, folder) != "" {
		t.Error("a record naming another kind of place is followed")
	}
	// the install script's place comes first when its helper is there
	installed := filepath.Join(homeDir, ".asyx-runtime", "versions", "9.9.9", "libexec", "asyx-keys")
	os.MkdirAll(filepath.Dir(installed), 0o755)
	os.WriteFile(filepath.Join(homeDir, ".asyx-runtime", "current"), []byte("9.9.9\n"), 0o644)
	record(npm)
	if helperPath(homeDir, folder) != npm {
		t.Error("an install-script place with no helper in it hides the npm helper")
	}
	os.Symlink(self, installed)
	if helperPath(homeDir, folder) != installed {
		t.Error("the install script's place does not come first")
	}
	os.Remove(installed)
	// the recorded helper gone (npm uninstalled it): install asyx again
	os.Remove(npm)
	if _, err := token(); !reinstall(err) {
		t.Fatalf("with the recorded helper gone: %v, not key_reinstall_asyx", err)
	}
}
