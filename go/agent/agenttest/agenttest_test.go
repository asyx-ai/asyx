package agenttest_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"asyx.ai/agent"
	"asyx.ai/agent/agenttest"
)

const (
	request = "request-value_AAAAAAAAAAAA"
	state   = "state-of-the-browser_A"
)

func standIn(t *testing.T) (*agenttest.StandIn, *agent.Client) {
	t.Helper()
	s, err := agenttest.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s, s.Client()
}

func refusal(t *testing.T, err error) *agent.Error {
	t.Helper()
	e, ok := errors.AsType[*agent.Error](err)
	if !ok {
		t.Fatalf("got %v, want a refusal", err)
	}
	return e
}

// A whole sign-in and an agent's token, against the stand-in, whose key is its own.
func TestStandIn(t *testing.T) {
	s, c := standIn(t)
	ctx := context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	started, err := c.StartSignIn(ctx, agenttest.AppID, request)
	must(err)
	code, back, err := s.OpenSignInPage(started.SignInAddress + "&state=" + state)
	must(err)
	given, err := c.ExchangeSignInCode(ctx, agenttest.AppID, code)
	must(err)
	person, err := c.CheckSignInTicket(ctx, given.Ticket, agent.SignIn{AppID: agenttest.AppID, Account: started.Account, RequestValue: request})
	must(err)
	if back != state || person.Email != agenttest.Email || person.Account != started.Account || person.How != "passkey" {
		t.Errorf("got %+v", person)
	}
	if e := refusal(t, second(c.ExchangeSignInCode(ctx, agenttest.AppID, code))); e.Reason != "code_not_valid" || !strings.HasPrefix(e.Message, "This sign-in code does not work") {
		t.Errorf("a code used twice: %+v", e)
	}
	token, err := c.AgentToken(ctx, agenttest.AgentID)
	must(err)
	who, err := c.CheckAgentToken(ctx, token.Token, token.AppID)
	must(err)
	if who.ID != agenttest.AgentID || who.Account != started.Account {
		t.Errorf("got %+v", who)
	}
	if e := refusal(t, second(c.CheckAgentToken(ctx, given.Ticket, agenttest.AppID))); e.Code != agent.CodeTokenRefused {
		t.Errorf("a ticket as a token: %+v", e)
	}
	asked := s.Questions()
	if again, err := c.AgentToken(ctx, agenttest.AgentID); err != nil || again != token || s.Questions() != asked {
		t.Error("the token is not held")
	}
	// another stand-in has another key
	other, _ := standIn(t)
	if e := refusal(t, second(other.Client().CheckAgentToken(ctx, token.Token, token.AppID))); e.Message != "This token is not accepted: the signature is wrong." {
		t.Errorf("another key: %+v", e)
	}
	s.Refuse("added_later", "Not today.")
	if e := refusal(t, second(c.StartSignIn(ctx, agenttest.AppID, request))); e.Reason != "added_later" || e.Message != "Not today." || e.Code != agent.CodeRefused {
		t.Errorf("got %+v", e)
	}
	s.StopCertificates(true)
	if e := refusal(t, second(c.StartSignIn(ctx, agenttest.AppID, request))); e.Code != agent.CodeAppStopped {
		t.Errorf("got %+v", e)
	}
}

func second[T any](_ T, err error) error { return err }

// Against the stand-in, a ticket checked against another request value, and a person's ticket given as a token, each carry the kind.
func TestStandInGivesKind(t *testing.T) {
	s, c := standIn(t)
	ctx := context.Background()
	started, err := c.StartSignIn(ctx, agenttest.AppID, request)
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := s.OpenSignInPage(started.SignInAddress + "&state=" + state)
	if err != nil {
		t.Fatal(err)
	}
	given, err := c.ExchangeSignInCode(ctx, agenttest.AppID, code)
	if err != nil {
		t.Fatal(err)
	}
	if e := refusal(t, second(c.CheckSignInTicket(ctx, given.Ticket, agent.SignIn{AppID: agenttest.AppID, Account: started.Account, RequestValue: "another-request-value_AAAA"}))); e.Code != agent.CodeTicketRefused || e.Kind != agent.KindOtherSignIn {
		t.Errorf("another request value: %+v", e)
	}
	if e := refusal(t, second(c.CheckAgentToken(ctx, given.Ticket, agenttest.AppID))); e.Code != agent.CodeTokenRefused || e.Kind != agent.KindNotForAnAgent {
		t.Errorf("a ticket as a token: %+v", e)
	}
}

// No token, ticket, code, request value or key is in an error, however it is printed, in a file, or in what the process prints or logs.
func TestNoSecretIsShown(t *testing.T) {
	printed, err := os.CreateTemp(t.TempDir(), "printed")
	if err != nil {
		t.Fatal(err)
	}
	defer printed.Close() // Windows removes no file that is open
	stdout, stderr := os.Stdout, os.Stderr
	os.Stdout, os.Stderr = printed, printed
	log.SetOutput(printed)
	logger := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(printed, &slog.HandlerOptions{Level: slog.LevelDebug})))
	defer func() { os.Stdout, os.Stderr = stdout, stderr; log.SetOutput(stderr); slog.SetDefault(logger) }()

	s, c := standIn(t)
	ctx := context.Background()
	started, err := c.StartSignIn(ctx, agenttest.AppID, request)
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := s.OpenSignInPage(started.SignInAddress + "&state=" + state)
	if err != nil {
		t.Fatal(err)
	}
	given, err := c.ExchangeSignInCode(ctx, agenttest.AppID, code)
	if err != nil {
		t.Fatal(err)
	}
	token, err := c.AgentToken(ctx, agenttest.AgentID)
	if err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(s.Home, ".asyx", "apps", agenttest.AppID)
	key, err := os.ReadFile(filepath.Join(folder, "private.pem.key"))
	if err != nil {
		t.Fatal(err)
	}
	secrets := []string{request, code, strings.Split(string(key), "\n")[1]}
	for _, signed := range []string{given.Ticket, token.Token} {
		secrets = append(secrets, strings.Split(signed, ".")[1:]...)
	}

	good := agent.SignIn{AppID: agenttest.AppID, Account: started.Account, RequestValue: request}
	with := func(change func(*agent.SignIn)) agent.SignIn { x := good; change(&x); return x }
	var errs []error
	checks := func() {
		for _, ticket := range []string{given.Ticket + "x", token.Token, given.Ticket + ".x", request} {
			errs = append(errs, second(c.CheckSignInTicket(ctx, ticket, good)))
		}
		for _, other := range []agent.SignIn{with(func(x *agent.SignIn) { x.AppID = "x" }), with(func(x *agent.SignIn) { x.Account = "x" }), with(func(x *agent.SignIn) { x.RequestValue = "x" }), with(func(x *agent.SignIn) { x.Account = "" })} {
			errs = append(errs, second(c.CheckSignInTicket(ctx, given.Ticket, other)))
		}
		errs = append(errs, second(c.CheckAgentToken(ctx, given.Ticket, agenttest.AppID)), second(c.CheckAgentToken(ctx, token.Token, "x")), second(c.CheckAgentToken(ctx, token.Token, "")))
	}
	asks := func(c *agent.Client) {
		errs = append(errs, second(c.ExchangeSignInCode(ctx, agenttest.AppID, code)), second(c.StartSignIn(ctx, agenttest.AppID, request)), second(c.AgentToken(ctx, agenttest.AgentID)), second(c.AskAsApp(ctx, agenttest.AppID, "token", map[string]any{"code": code})))
	}
	checks()
	s.Refuse("code_not_valid", "No.")
	asks(s.Client())
	s.StopCertificates(true)
	asks(s.Client())
	errs = append(errs, second(c.AskAsApp(ctx, agenttest.AppID, "token", map[string]any{"code": code, "x": func() {}})))
	for _, change := range []func() error{
		func() error { return os.Remove(filepath.Join(folder, "device.pem.crt")) },
		func() error { return os.WriteFile(filepath.Join(folder, "private.pem.key"), key[:100], 0o600) },
	} {
		if err := change(); err != nil {
			t.Fatal(err)
		}
		asks(s.Client())
	}
	if len(errs) != 28 {
		t.Errorf("%d errors", len(errs))
	}

	var shown strings.Builder
	for _, e := range errs {
		if e == nil {
			t.Fatal("it was not refused")
		}
		asJSON, _ := json.Marshal(e)
		fmt.Fprintf(&shown, "%s\n%v\n%+v\n%#v\n%s\n", e, e, e, e, asJSON)
		for inner := errors.Unwrap(e); inner != nil; inner = errors.Unwrap(inner) {
			fmt.Fprintf(&shown, "%+v\n%#v\n", inner, inner)
		}
	}
	if out, err := os.ReadFile(printed.Name()); err != nil || len(out) > 0 {
		t.Errorf("it printed %q (%v)", out, err)
	}
	err = filepath.WalkDir(s.Home, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Name() == "private.pem.key" {
			return err
		}
		content, err := os.ReadFile(path)
		shown.Write(bytes.ToValidUTF8(content, nil))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range secrets {
		if len(secret) < 20 || strings.Contains(shown.String(), secret) {
			t.Errorf("a secret of %d characters is shown", len(secret))
		}
	}
}
