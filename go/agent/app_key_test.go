package agent

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"asyx.ai/agent/internal/broker"
)

// TestAppKeyInChip: an app that accepts agents, its key in the chip, connects through the helper for each call made with its key:
// AskAsApp, StartSignIn and ExchangeSignInCode; it is never dialled by this module and reads no key file. The helper's refusals come
// as the three codes: try_again as key_try_again, run_setup and app_not_here (a Mac restored from another one) as key_run_setup, a
// helper that is missing as key_reinstall_asyx.
func TestAppKeyInChip(t *testing.T) {
	t.Setenv("ASYX_KEYS", "")
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	who := whole.Whole["onty"]
	inChip := json.RawMessage(`{"private.pem.key": null, "enclave-key.ref": {"key": "own"}}`)
	expires := time.Now().Add(10 * time.Minute).UTC().Format(time.RFC3339)
	answers := func(b *broker.Broker) {
		b.Next = func() broker.Step {
			return broker.Step{Answers: func(q broker.Question) []broker.Answer {
				data := map[string]any{"ok": true, "appId": who.ID, "expiresAt": expires}
				switch {
				case strings.HasSuffix(q.Topic, "/sign_in_start"):
					data["account"] = "acct_1"
				case strings.HasSuffix(q.Topic, "/sign_in_exchange"):
					data["ticket"] = "the ticket"
				default:
					data["said"] = "yes"
				}
				payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": data})
				return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
			}}
		}
	}
	noDial := func(context.Context, string, string) (net.Conn, error) {
		t.Error("a key in the chip is never dialled by this module")
		return nil, errLost
	}

	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	log := withHelper(t, b, helperDoes{})
	homeDir := home(t, b, who, inChip)
	dir := filepath.Join(homeDir, ".asyx", who.Folder)
	if keyPlace(who.ID, dir) != "enclave" || keyPlace(who.ID) != "file" {
		t.Fatal("keyPlace does not say the chip for the app's own folder")
	}
	answers(b)
	c := &Client{Home: homeDir, Dial: noDial, WaitForAgents: -1}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	said, err := c.AskAsApp(ctx, who.ID, "token", nil)
	if err != nil || said["said"] != "yes" {
		t.Fatalf("AskAsApp: %v, %v", said, err)
	}
	started, err := c.StartSignIn(ctx, who.ID, "request-value_AAAAAAAAAAAA")
	if err != nil || started.AppID != who.ID || started.Account != "acct_1" {
		t.Fatalf("StartSignIn: %+v, %v", started, err)
	}
	ticket, err := c.ExchangeSignInCode(ctx, who.ID, "the code")
	if err != nil || ticket.Ticket != "the ticket" {
		t.Fatalf("ExchangeSignInCode: %+v, %v", ticket, err)
	}
	if got := strings.Join(asked(t, log), " "); got != "hello connect hello connect hello connect" {
		t.Errorf("the helper was asked %q", got)
	}
	seen, _, _ := b.Seen()
	for _, s := range seen {
		if s.ClientID != who.ID {
			t.Errorf("the broker saw %q", s.ClientID)
		}
	}

	for _, k := range []struct {
		does helperDoes
		code Code
	}{
		{helperDoes{Connect: "try_again"}, CodeKeyTryAgain},
		{helperDoes{Connect: "run_setup"}, CodeKeyRunSetup},
		{helperDoes{Connect: "app_not_here"}, CodeKeyRunSetup},
		{helperDoes{Is: "missing"}, CodeKeyReinstallAsyx},
	} {
		b, err := broker.New()
		if err != nil {
			t.Fatal(err)
		}
		withHelper(t, b, k.does)
		homeDir := home(t, b, who, inChip)
		answers(b)
		c := &Client{Home: homeDir, Dial: noDial, WaitForAgents: -1}
		if _, err := c.AskAsApp(ctx, who.ID, "token", nil); !isCode(err, k.code) {
			t.Errorf("AskAsApp with the helper %+v: %v, not %s", k.does, err, k.code)
		}
		if _, err := c.StartSignIn(ctx, who.ID, "request-value_AAAAAAAAAAAA"); !isCode(err, k.code) {
			t.Errorf("StartSignIn with the helper %+v: %v, not %s", k.does, err, k.code)
		}
		if _, err := c.ExchangeSignInCode(ctx, who.ID, "the code"); !isCode(err, k.code) {
			t.Errorf("ExchangeSignInCode with the helper %+v: %v, not %s", k.does, err, k.code)
		}
		b.Close()
	}
}

// TestAppKeyGoesToAFile: asyx brings an app's key from the chip to a file while a call runs, after the module has read the folder and
// before the helper connects. The helper then finds no reference; the module looks again where the key is and asks with the file, once.
func TestAppKeyGoesToAFile(t *testing.T) {
	t.Setenv("ASYX_KEYS", "")
	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	who := whole.Whole["onty"]
	log := withHelper(t, b, helperDoes{})
	homeDir := home(t, b, who, json.RawMessage(`{"private.pem.key": null, "enclave-key.ref": {"key": "own"}, "enclave-key.pub": {"public": "own"}}`))
	dir := filepath.Join(homeDir, ".asyx", who.Folder)
	b.Next = func() broker.Step {
		return broker.Step{Answers: func(q broker.Question) []broker.Answer {
			payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": map[string]any{"ok": true}})
			return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
		}}
	}
	c := &Client{Home: homeDir, Dial: b.Dial, WaitForAgents: -1}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	read, err := c.identity(ctx, &onty, who.ID)
	if err != nil || !read.key.chip {
		t.Fatalf("the key is not in the chip: %v, %v", read, err)
	}
	certificate, key, err := b.Identity(who.ID)
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{"private.pem.key": key, "device.pem.crt": certificate} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	os.Remove(filepath.Join(dir, "enclave-key.ref"))
	os.Remove(filepath.Join(dir, "enclave-key.pub"))
	said, err := c.askWith(ctx, &onty, read, "return_address", map[string]any{"requestId": "go-1"})
	if err != nil || said["ok"] != true {
		t.Fatalf("after the key went to a file: %v, %v", said, err)
	}
	seen, _, _ := b.Seen()
	if len(seen) != 1 || connects(t, log) != 1 {
		t.Errorf("%d connections reached the server and the helper was asked %d times, want one each", len(seen), connects(t, log))
	}
	// the helper's refusal stays what it is while the key is still in the chip
	if err := os.WriteFile(filepath.Join(dir, "enclave-key.ref"), []byte(key), 0o600); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(dir, "private.pem.key"))
	withHelper(t, b, helperDoes{Connect: "run_setup"})
	if _, err := c.AskAsApp(ctx, who.ID, "return_address", nil); !isCode(err, CodeKeyRunSetup) {
		t.Errorf("a key in the chip that does not work: %v, not key_run_setup", err)
	}
}
