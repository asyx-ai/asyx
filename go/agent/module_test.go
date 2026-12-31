package agent

import (
	"context"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"asyx.ai/agent/internal/broker"
)

func brokerWith(t *testing.T, change string) (*broker.Broker, wholeIdentity, string) {
	t.Helper()
	return brokerFor(t, "onty", change)
}

func brokerFor(t *testing.T, name, change string) (*broker.Broker, wholeIdentity, string) {
	t.Helper()
	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.Close)
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	who := whole.Whole[name]
	return b, who, home(t, b, who, []byte(change))
}

func yes(q broker.Question) []broker.Answer {
	instance, _ := q.Message["instanceId"].(string)
	return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: []byte(`{"type":"identity_ack","instanceId":"` + instance + `","data":{"ok":true}}`)}}
}

func isCode(err error, code Code) bool {
	refusal, ok := errors.AsType[*Error](err)
	return ok && refusal.Code == code
}

// With TLS 1.3 the client has finished before the server looks at its certificate, so the alert comes after the handshake.
func TestRefusedCertificateInTLS13(t *testing.T) {
	b, who, dir := brokerWith(t, "{}")
	b.Next = func() broker.Step { return broker.Step{At: "tls", Does: "alert after the handshake"} }
	c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
	for range 20 { // the alert and the end of the connection race
		if _, err := c.AskAsApp(context.Background(), who.ID, "token", nil); !isCode(err, CodeAppStopped) {
			t.Fatalf("got %v, want %s", err, CodeAppStopped)
		}
	}
}

// Several Clients of one process have no connection of one identity at the same time either, also when AWS closes late and when the
// folder is reached by two paths.
func TestOneConnectionForAnIdentity(t *testing.T) {
	for name, k := range map[string]*kind{"onty": &onty, "agent": &anAgent} {
		b, who, dir := brokerFor(t, name, "{}")
		link := filepath.Join(t.TempDir(), "link")
		if runtime.GOOS == "windows" { // a link needs a right there that a person's own account has not; other letters are a second path
			link = strings.ToUpper(dir)
		} else if err := os.Symlink(dir, link); err != nil {
			t.Fatal(err)
		}
		b.Next = func() broker.Step { return broker.Step{Answers: yes, ClosesLate: 10 * time.Millisecond} }
		var all sync.WaitGroup
		for n := range 4 {
			c := &Client{Home: []string{dir, link}[n%2], Dial: b.Dial, WaitForAgents: -1}
			for range 3 {
				all.Go(func() {
					if _, err := c.ask(context.Background(), k, who.ID, "token", nil, noAnswer); err != nil {
						t.Error(err)
					}
				})
			}
		}
		all.Wait()
		if seen, most, _ := b.Seen(); len(seen) != 12 || most != 1 {
			t.Errorf("%s: %d connections, %d at once; want 12, and one at a time", name, len(seen), most)
		}
	}
}

// A call does not take over the failure of one whose time is over and that is only leaving.
func TestANewCallAfterOneThatIsOver(t *testing.T) {
	b, who, dir := brokerFor(t, "agent", "{}")
	steps := make(chan broker.Step, 2)
	steps <- broker.Step{At: "publish", Does: "nothing", ClosesLate: 300 * time.Millisecond}
	steps <- broker.Step{Answers: func(q broker.Question) []broker.Answer {
		instance, _ := q.Message["instanceId"].(string)
		return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: []byte(`{"type":"identity_ack","instanceId":"` + instance + `","data":{"ok":true,"agentId":"` + q.ID +
			`","appId":"app_0A1B2C3D4E5F","token":"x","renewAt":"2100-01-01T00:00:00Z","expiresAt":"2100-01-02T00:00:00Z"}}`)}}
	}}
	b.Next = func() broker.Step { return <-steps }
	c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
	short, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if _, err := c.AgentToken(short, who.ID); !isCode(err, CodeUnreachable) {
		t.Fatalf("got %v, want no answer", err)
	}
	if given, err := c.AgentToken(context.Background(), who.ID); err != nil || given.Token != "x" {
		t.Errorf("the next call: %v", err)
	}
	if seen, most, _ := b.Seen(); len(seen) != 2 || most != 1 {
		t.Errorf("%d connections, %d at once; want two, one after the other", len(seen), most)
	}
}

// Files that are replaced while a refused connection waits are those of the next try.
func TestFilesAreReadForEachTry(t *testing.T) {
	b, who, dir := brokerWith(t, "{}")
	certificate, key, err := b.Identity(who.ID)
	if err != nil {
		t.Fatal(err)
	}
	var first string
	tries := 0
	b.Next = func() broker.Step {
		tries++
		if tries == 1 {
			return broker.Step{At: "connect", Does: "close"}
		}
		return broker.Step{Answers: yes}
	}
	folder := filepath.Join(dir, ".asyx", who.Folder)
	c := &Client{Home: dir, Dial: b.Dial, OnWait: func(time.Duration) {
		first = string(certificate)
		os.WriteFile(filepath.Join(folder, "private.pem.key"), []byte(key), 0o600)
		os.WriteFile(filepath.Join(folder, "device.pem.crt"), []byte(certificate), 0o600)
	}}
	if _, err := c.AskAsApp(context.Background(), who.ID, "token", nil); err != nil || first == "" {
		t.Fatalf("replaced %v: %v", first != "", err)
	}
	seen, _, _ := b.Seen()
	if len(seen) != 2 || seen[0].Certificate == seen[1].Certificate {
		t.Errorf("%d connections; want two, the second with the new certificate", len(seen))
	}
}

// Go has no exported type for these alerts, so the module knows them by their text, which another version of Go could change. Each text
// has a test of its own: here five, and TestAlertCertificateRequired.
func TestAlertBadCertificate(t *testing.T) {
	alertHasText(t, "bad_certificate", "tls: bad certificate")
}

func TestAlertUnsupportedCertificate(t *testing.T) {
	alertHasText(t, "unsupported_certificate", "tls: unsupported certificate")
}

func TestAlertRevokedCertificate(t *testing.T) {
	alertHasText(t, "certificate_revoked", "tls: revoked certificate")
}

func TestAlertExpiredCertificate(t *testing.T) {
	alertHasText(t, "certificate_expired", "tls: expired certificate")
}

func TestAlertUnknownCertificate(t *testing.T) {
	alertHasText(t, "certificate_unknown", "tls: unknown certificate")
}

func alertHasText(t *testing.T, alert, text string) {
	t.Helper()
	b, who, dir := brokerWith(t, "{}")
	b.Next = func() broker.Step { return broker.Step{At: "tls", Does: "alert " + alert} }
	raw, err := b.Dial(context.Background(), "tcp", broker.Endpoint+":443")
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	conn := tls.Client(raw, &tls.Config{ServerName: broker.Endpoint, InsecureSkipVerify: true})
	if err := conn.Handshake(); err == nil || err.Error() != "remote error: "+text || !certificateAlert(err) {
		t.Errorf("Go says %q, want %q", err, "remote error: "+text)
	}
	c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
	if _, err := c.AskAsApp(context.Background(), who.ID, "token", nil); !isCode(err, CodeAppStopped) {
		t.Errorf("got %v, want %s", err, CodeAppStopped)
	}
}

// Only TLS 1.3 has the alert certificate_required, and only for a client that sends none, as this module never does.
func TestAlertCertificateRequired(t *testing.T) {
	b, _, _ := brokerWith(t, "{}")
	raw, err := b.Dial(context.Background(), "tcp", broker.Endpoint+":443")
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM([]byte(b.Root))
	conn := tls.Client(raw, &tls.Config{ServerName: broker.Endpoint, RootCAs: roots, NextProtos: []string{"x-amzn-mqtt-ca"}})
	if _, err := conn.Read(make([]byte, 1)); !certificateAlert(err) {
		t.Errorf("%v is not taken for a refused certificate", err)
	}
}

func TestLineBreakInATicket(t *testing.T) {
	var good struct {
		Cases []struct {
			Call map[string]struct{ Token string }
		}
	}
	readCases(t, "agent-token.json", &good)
	var published struct{ Keys map[string]map[string]any }
	readCases(t, "keys.json", &published)
	key := published.Keys["key-1"]
	number, _ := key["kid"].(string)
	keys := map[string]*rsa.PublicKey{number: rsaKey(key)}
	token := good.Cases[0].Call["check_agent_token"].Token
	if wrong := takeApart(token).by(keys); wrong != "" {
		t.Error(wrong)
	}
	if wrong := takeApart(token[:len(token)-9] + "\r\n" + token[len(token)-9:]).by(keys); wrong != KindSignatureWrong {
		t.Errorf("a line break in the signature: %q", wrong)
	}
	if takeApart("\n"+token).header != nil {
		t.Error("a line break in the header is passed over")
	}
}

// A call that was cancelled before it began asks nothing.
func TestCancelledBeforeItBegan(t *testing.T) {
	b, who, dir := brokerFor(t, "agent", "{}")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := (&Client{Home: dir, Dial: b.Dial}).AgentToken(ctx, who.ID)
	if seen, _, _ := b.Seen(); !errors.Is(err, context.Canceled) || len(seen) != 0 {
		t.Errorf("%v, %d connections", err, len(seen))
	}
}

// A caller who cancels gets their own word back, at once, and nothing stays open.
func TestCancel(t *testing.T) {
	b, who, dir := brokerWith(t, "{}")
	for _, at := range []string{"connect", "subscribe", "publish"} {
		b.Next = func() broker.Step { return broker.Step{At: at, Does: "nothing"} }
		ctx, cancel := context.WithCancel(context.Background())
		time.AfterFunc(100*time.Millisecond, cancel)
		from := time.Now()
		_, err := (&Client{Home: dir, Dial: b.Dial}).AskAsApp(ctx, who.ID, "token", nil)
		if !errors.Is(err, context.Canceled) || time.Since(from) > 3*time.Second {
			t.Errorf("%s: %v after %v", at, err, time.Since(from))
		}
	}
	for range 200 {
		if b.Open() == 0 {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Error("a connection stays open")
}

// A key and a certificate that do not fit are read once more, and no more than once.
func TestKeyAndCertificateAreReadOnceMore(t *testing.T) {
	kept := betweenReads
	defer func() { betweenReads = kept }()
	b, who, dir := brokerWith(t, "{}")
	b.Next = func() broker.Step { return broker.Step{Answers: yes} }
	file := filepath.Join(dir, ".asyx", who.Folder, "private.pem.key")
	right, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	_, another, err := b.Identity(who.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, replaced := range []bool{true, false} {
		if err := os.WriteFile(file, []byte(another), 0o600); err != nil {
			t.Fatal(err)
		}
		waited := 0
		betweenReads = func(context.Context) {
			waited++
			if replaced { // the other file of a replacement arrives
				os.WriteFile(file, right, 0o600)
			}
		}
		_, err := (&Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}).AskAsApp(context.Background(), who.ID, "token", nil)
		if waited != 1 || replaced && err != nil || !replaced && !isCode(err, CodeUnreachable) {
			t.Errorf("replaced %v: read again %d times, %v", replaced, waited, err)
		}
	}
	if seen, _, _ := b.Seen(); len(seen) != 1 {
		t.Errorf("%d connections, want one: nothing is asked with a pair that does not fit", len(seen))
	}
}

// It works in a folder that nobody can write to, and leaves every file, mode and time as it was.
func TestOnlyReads(t *testing.T) {
	b, who, dir := brokerWith(t, "{}")
	set := func(folder, file os.FileMode) {
		err := filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				return os.Chmod(path, folder)
			}
			return os.Chmod(path, file)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if runtime.GOOS == "windows" { // a mode holds nobody back there: every right to write is refused to everyone (S-1-1-0)
		icacls := func(args ...string) {
			if out, err := exec.Command("icacls", append([]string{dir}, args...)...).CombinedOutput(); err != nil {
				t.Fatalf("%v: %s", err, out)
			}
		}
		icacls("/deny", "*S-1-1-0:(OI)(CI)(WD,AD,WEA,WA,DE,DC)")
		defer icacls("/remove:d", "*S-1-1-0")
	} else {
		set(0o500, 0o400)
		defer set(0o700, 0o600)
	}
	if os.WriteFile(filepath.Join(dir, ".asyx", "x"), nil, 0o600) == nil {
		t.Fatal("the folder can be written to, so this shows nothing")
	}
	before := everyFile(t, dir)
	answers := yes
	b.Next = func() broker.Step { return broker.Step{Answers: answers} }
	c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
	ctx := context.Background()
	if _, err := c.AskAsApp(ctx, who.ID, "token", nil); err != nil {
		t.Error(err)
	}
	c.StartSignIn(ctx, who.ID, "x")
	c.ExchangeSignInCode(ctx, who.ID, "x")
	c.AgentToken(ctx, "agent_0A1B2C3D4E5F")
	b.Next = func() broker.Step { return broker.Step{At: "connect", Does: "close"} }
	c.AskAsApp(ctx, who.ID, "token", nil)
	if !reflect.DeepEqual(everyFile(t, dir), before) {
		t.Error("a file was written, made or changed")
	}
}

// moved does to an agent's folder what asyx and @asyx/agent do when Asyx removed the agent: the code goes in it, and then one rename.
func moved(t *testing.T, home string, who wholeIdentity, code string) {
	t.Helper()
	folder, place := filepath.Join(home, ".asyx", who.Folder), removedPlace(home, who.ID)
	err := errors.Join(os.WriteFile(filepath.Join(folder, "removed.json"), []byte(`{"code":"`+code+`","at":"2026-11-30T09:00:00.000Z"}`), 0o600),
		os.MkdirAll(filepath.Dir(place), 0o700), os.Rename(folder, place))
	if err != nil {
		t.Error(err)
	}
}

// says answers a question with this data.
func says(data string) func(broker.Question) []broker.Answer {
	return func(q broker.Question) []broker.Answer {
		instance, _ := q.Message["instanceId"].(string)
		return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: []byte(`{"type":"identity_ack","instanceId":"` + instance + `","data":` + data + `}`)}}
	}
}

func tokenFor(id string, renewAt string) string {
	return `{"ok":true,"agentId":"` + id + `","appId":"app_0A1B2C3D4E5F","token":"x","renewAt":"` + renewAt + `","expiresAt":"2100-01-02T00:00:00Z"}`
}

func isRemoved(t *testing.T, given AgentToken, err error, code string) {
	t.Helper()
	refusal, ok := errors.AsType[*Error](err)
	if !ok || *refusal != (Error{Code: CodeRefused, Reason: code, Message: removedSays[code]}) || given != (AgentToken{}) {
		t.Errorf("got %v, %#v; want refused with %s", given.Token != "", err, code)
	}
}

var removals = []string{"agent_removed", "app_removed"}

// An agent in the removed place is refused with its code and Asyx's words, with a network and without one, and Asyx hears nothing.
func TestRemovedAgentIsNotAsked(t *testing.T) {
	for _, code := range removals {
		b, who, dir := brokerFor(t, "agent", "{}")
		b.Next = func() broker.Step { return broker.Step{Answers: says(tokenFor(who.ID, "2100-01-01T00:00:00Z"))} }
		reached := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
		if _, err := reached.AgentToken(context.Background(), who.ID); err != nil { // and from now on it holds one
			t.Fatal(err)
		}
		b.Seen()
		moved(t, dir, who, code)
		tried := 0
		alone := &Client{Home: dir, WaitForAgents: -1, Dial: func(context.Context, string, string) (net.Conn, error) {
			tried++
			return nil, errors.New("no network")
		}}
		for _, c := range []*Client{reached, alone, {Home: dir, Dial: b.Dial}} {
			for range 2 {
				given, err := c.AgentToken(context.Background(), who.ID)
				isRemoved(t, given, err, code)
			}
		}
		if seen, _, _ := b.Seen(); len(seen) != 0 || tried != 0 {
			t.Errorf("%d connections, %d tries without a network; want none", len(seen), tried)
		}
	}
}

// Whatever the removed place holds and whatever Asyx answers, every file and folder stays as it was.
func TestRemovedPlaceIsOnlyRead(t *testing.T) {
	ask := func(t *testing.T, c *Client, id, code string) {
		t.Helper()
		before := everyFile(t, c.Home)
		given, err := c.AgentToken(context.Background(), id)
		isRemoved(t, given, err, code)
		if !reflect.DeepEqual(everyFile(t, c.Home), before) {
			t.Error("a file or a folder was written, made, moved or changed")
		}
	}
	for _, code := range removals {
		// in the removed place, whole; then with its own folder there again; then with no code
		b, who, dir := brokerFor(t, "agent", "{}")
		moved(t, dir, who, code)
		c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
		ask(t, c, who.ID, code)
		write(t, b, filepath.Join(dir, ".asyx", who.Folder), who.ID, who.Files)
		ask(t, c, who.ID, code)
		if err := os.Remove(filepath.Join(removedPlace(dir, who.ID), "removed.json")); err != nil {
			t.Fatal(err)
		}
		ask(t, c, who.ID, "agent_removed")
		if seen, _, _ := b.Seen(); len(seen) != 0 {
			t.Errorf("%d connections; want none, with no certificate of either folder", len(seen))
		}

		// not moved: Asyx says it, the folder stays, and each call asks again, with the agent's own certificate
		b, who, dir = brokerFor(t, "agent", "{}")
		b.Next = func() broker.Step {
			return broker.Step{Answers: says(`{"ok":false,"error":"` + code + `","message":"` + removedSays[code] + `"}`)}
		}
		c = &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
		ask(t, c, who.ID, code)
		ask(t, c, who.ID, code)
		if seen, _, _ := b.Seen(); len(seen) != 2 {
			t.Errorf("%d connections, want two: each call asks", len(seen))
		}
		b.Next = func() broker.Step { return broker.Step{At: "reach"} }
		if _, err := c.AgentToken(context.Background(), who.ID); !isCode(err, CodeUnreachable) {
			t.Errorf("without a network, before it has moved: %v", err)
		}
	}
}

// A folder there that may not be listed, or not be written to, is there all the same.
func TestRemovedPlaceWithOtherRights(t *testing.T) {
	for _, rights := range []os.FileMode{0o500, 0o300, 0o100} {
		_, who, dir := brokerFor(t, "agent", "{}")
		moved(t, dir, who, "app_removed")
		place := removedPlace(dir, who.ID)
		if err := os.Chmod(place, rights); err != nil {
			t.Fatal(err)
		}
		given, err := (&Client{Home: dir}).AgentToken(context.Background(), who.ID)
		isRemoved(t, given, err, "app_removed")
		os.Chmod(place, 0o700) // so that it can be cleaned up
	}
}

// An agent that moves while its token is asked for answers the code of the removed place, at whatever moment it moves.
func TestAgentMovesWhileItIsAsked(t *testing.T) {
	const ahead, over = "2100-01-01T00:00:00Z", "2020-01-01T00:00:00Z"
	for _, code := range removals {
		start := func(t *testing.T) (*broker.Broker, *Client, wholeIdentity, func()) {
			b, who, dir := brokerFor(t, "agent", "{}")
			return b, &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}, who, sync.OnceFunc(func() { moved(t, dir, who, code) })
		}
		removed := func(t *testing.T, c *Client, who wholeIdentity) {
			t.Helper()
			given, err := c.AgentToken(context.Background(), who.ID)
			isRemoved(t, given, err, code)
		}
		t.Run(code+", before its files are read again for the next try", func(t *testing.T) {
			b, c, who, move := start(t)
			b.Next = func() broker.Step { return broker.Step{At: "connect", Does: "close"} }
			c.WaitForAgents, c.OnWait = 5*time.Second, func(time.Duration) { move() }
			removed(t, c, who)
			if seen, _, _ := b.Seen(); len(seen) != 1 {
				t.Errorf("%d connections, want the one before it moved", len(seen))
			}
		})
		t.Run(code+", between the two readings of its files", func(t *testing.T) {
			kept := betweenReads
			defer func() { betweenReads = kept }()
			b, c, who, move := start(t)
			_, another, err := b.Identity(who.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(c.Home, ".asyx", who.Folder, "private.pem.key"), []byte(another), 0o600); err != nil {
				t.Fatal(err)
			}
			betweenReads = func(context.Context) { move() }
			removed(t, c, who)
		})
		for name, data := range map[string]string{"gives a token": tokenFor("agent_0A1B2C3D4E5F", ahead), "refuses": `{"ok":false,"error":"agent_paused","message":"This agent is paused."}`} {
			t.Run(code+", while Asyx "+name, func(t *testing.T) {
				b, c, who, move := start(t)
				b.Next = func() broker.Step {
					return broker.Step{Answers: func(q broker.Question) []broker.Answer { move(); return says(data)(q) }}
				}
				removed(t, c, who)
				removed(t, c, who) // and no token that came is held
			})
		}
		t.Run(code+", while three callers share the question and one of them cancels", func(t *testing.T) {
			b, c, who, move := start(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			gone := make(chan struct{})
			b.Next = func() broker.Step {
				return broker.Step{Answers: func(q broker.Question) []broker.Answer {
					move()
					cancel()
					<-gone
					return says(tokenFor(who.ID, ahead))(q)
				}}
			}
			var all sync.WaitGroup
			all.Go(func() {
				defer close(gone)
				if _, err := c.AgentToken(ctx, who.ID); !errors.Is(err, context.Canceled) {
					t.Errorf("the one who cancels: %v", err)
				}
			})
			for { // the two others come while its question is on its way
				c.mu.Lock()
				on := len(c.asking) == 1
				c.mu.Unlock()
				if on {
					break
				}
				time.Sleep(time.Millisecond)
			}
			for range 2 {
				all.Go(func() { removed(t, c, who) })
			}
			all.Wait()
			if seen, _, _ := b.Seen(); len(seen) != 1 {
				t.Errorf("%d connections, want one", len(seen))
			}
		})
		t.Run(code+", and no answer comes while a token is held", func(t *testing.T) {
			b, c, who, move := start(t)
			b.Next = func() broker.Step { return broker.Step{Answers: says(tokenFor(who.ID, over))} }
			if _, err := c.AgentToken(context.Background(), who.ID); err != nil {
				t.Fatal(err)
			}
			b.Next = func() broker.Step { move(); return broker.Step{At: "reach"} }
			removed(t, c, who)
		})
	}
}
