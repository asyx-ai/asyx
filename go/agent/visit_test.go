package agent_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"asyx.ai/agent"
	"asyx.ai/agent/agenttest"
)

// visited is an app of somebody else on this computer, as its developer writes it with this module.
type visited struct {
	*httptest.Server
	address string // the app's own
	mu      sync.Mutex
	tokens  []string
	who     agent.Agent
	no      error
	status  int
}

func visitedApp(t *testing.T, client *agent.Client, appID, host string) *visited {
	t.Helper()
	v := &visited{status: http.StatusOK}
	v.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		v.mu.Lock()
		defer v.mu.Unlock()
		if r.URL.Path == "/.well-known/asyx-app" {
			json.NewEncoder(w).Encode(map[string]string{"app": appID, "address": v.address})
			return
		}
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		v.tokens = append(v.tokens, token)
		if v.who, v.no = client.CheckAgentToken(r.Context(), token, appID, agent.AtAddress(v.address)); v.no != nil {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path == "/slow" {
			w.WriteHeader(http.StatusOK)
			w.(http.Flusher).Flush()
			time.Sleep(50 * time.Millisecond)
		} else {
			w.WriteHeader(v.status)
		}
		io.Copy(w, r.Body)
	}))
	t.Cleanup(v.Close)
	_, port, _ := net.SplitHostPort(v.Listener.Addr().String())
	v.address = "http://" + host + ":" + port
	return v
}

func standIn(t *testing.T) (*agenttest.StandIn, *agent.Client) {
	t.Helper()
	asyx, err := agenttest.New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(asyx.Close)
	return asyx, asyx.Client()
}

func ask(t *testing.T, url, body string) *http.Request {
	t.Helper()
	r, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func codeOf(err error) agent.Code {
	if refusal, ok := errors.AsType[*agent.Error](err); ok {
		return refusal.Code
	}
	return ""
}

// The whole visit over a real connection on this computer: a name under localhost is never looked up.
func TestVisitApp(t *testing.T) {
	asyx, client := standIn(t)
	app := visitedApp(t, client, agenttest.VisitedAppID, "orders.localhost")
	for _, path := range []string{"/new", "/slow"} {
		answer, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, app.address+path, "one order"))
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(answer.Body) // also what comes after the head
		answer.Body.Close()
		if err != nil || answer.StatusCode != http.StatusOK || string(body) != "one order" {
			t.Errorf("%d %q %v", answer.StatusCode, body, err)
		}
		if answer.Request.Header.Get("Authorization") != "" {
			t.Error("the answer leads to the token")
		}
	}
	want := agent.Agent{ID: agenttest.AgentID, AppID: agenttest.VisitedAppID, Account: agenttest.Account, ComputerID: agenttest.ComputerID, Name: agenttest.AgentName, Home: agenttest.AppID}
	if !reflect.DeepEqual(app.who, want) {
		t.Errorf("the app sees %+v, want %+v", app.who, want)
	}
	if asyx.Questions() != 1 || app.tokens[0] != app.tokens[1] {
		t.Errorf("%d questions: the token was not held", asyx.Questions())
	}
	app.status = http.StatusForbidden // the check lets nobody in
	if answer, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, app.address, "")); err != nil || answer.StatusCode != http.StatusForbidden {
		t.Error(answer, err)
	}
}

type closes struct {
	io.Reader
	closed bool
}

func (c *closes) Close() error { c.closed = true; return nil }

func TestVisitStops(t *testing.T) {
	asyx, client := standIn(t)
	app := visitedApp(t, client, agenttest.VisitedAppID, "127.0.0.1")
	real := app.address
	app.address = "https://orders.example"
	if _, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, real, "")); codeOf(err) != agent.CodeOtherAddress {
		t.Error(err)
	}
	with := func(change func(*http.Request)) *http.Request { r := ask(t, real, ""); change(r); return r }
	for what, r := range map[string]*http.Request{
		"nil": nil, "no address": {}, "plain to another computer": ask(t, "http://orders.example", ""), "a name in it": ask(t, "https://owner@example.com", ""),
		"a token of its own": with(func(r *http.Request) { r.Header.Set("Authorization", "Bearer mine") }), "a token of its own in small letters": with(func(r *http.Request) { r.Header["authorization"] = []string{"Bearer mine"} }),
		"a header that is none": with(func(r *http.Request) { r.Header["a name"] = []string{"x"} }), "a line break": with(func(r *http.Request) { r.Header["X-Key"] = []string{"secret\n"} }), "a method that is none": with(func(r *http.Request) { r.Method = "GE T" }),
		"another host": with(func(r *http.Request) { r.Host = "other.example" }),
	} {
		if _, err := client.VisitApp(t.Context(), agenttest.AgentID, r); err == nil || codeOf(err) != "" || strings.Contains(err.Error(), "secret") {
			t.Errorf("%s: %v", what, err)
		}
	}
	if asyx.Questions() != 0 || len(app.tokens) != 0 {
		t.Error("Asyx was asked, or the app got a token")
	}
	body := &closes{Reader: strings.NewReader("one order")}
	for _, r := range []*http.Request{with(func(r *http.Request) { r.Method = "GE T" }), with(func(*http.Request) {})} { // a wrong call, and a card of another address
		r.Body, body.closed = body, false
		if _, err := client.VisitApp(t.Context(), agenttest.AgentID, r); err == nil || !body.closed {
			t.Errorf("the body of a request that was not sent stays open: %v", err)
		}
	}
	for id, reason := range map[string]string{agenttest.AppID: "app_takes_no_visits", "app_FFFFFFFFFFFF": "app_not_found"} {
		_, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, visitedApp(t, client, id, "localhost").address, ""))
		if refusal, ok := errors.AsType[*agent.Error](err); !ok || refusal.Code != agent.CodeRefused || refusal.Reason != reason {
			t.Error(err)
		}
	}
}

// A caller who cancels gets their own word back; a time that ran out is the app's.
func TestVisitEnds(t *testing.T) {
	_, client := standIn(t)
	never := make(chan struct{})
	silent := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-never }))
	defer silent.Close()
	defer close(never)
	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(50*time.Millisecond, cancel)
	if _, err := client.VisitApp(ctx, agenttest.AgentID, ask(t, silent.URL, "")); !errors.Is(err, context.Canceled) {
		t.Error(err)
	}
	ctx, cancel = context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if _, err := client.VisitApp(ctx, agenttest.AgentID, ask(t, silent.URL, "")); codeOf(err) != agent.CodeAppUnreachable && codeOf(err) != agent.CodeUnreachable {
		t.Error(err)
	}
}

// No token is in what a visit gives back, however it is printed, nor in the error of an app that is gone.
func TestVisitShowsNoToken(t *testing.T) {
	_, client := standIn(t)
	app := visitedApp(t, client, agenttest.VisitedAppID, "localhost")
	answer, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, app.address, ""))
	if err != nil {
		t.Fatal(err)
	}
	answer.Body.Close()
	app.CloseClientConnections()
	app.Close()
	_, gone := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, app.address, "")) // with the token held
	if codeOf(gone) != agent.CodeAppUnreachable || errors.Unwrap(gone) != nil {
		t.Errorf("%#v", gone)
	}
	shown := fmt.Sprintf("%+v %#v %+v %#v %+v %v %#v", answer, answer, answer.Request, answer.Request, answer.Body, gone, gone)
	if token := app.tokens[0]; len(token) < 100 || strings.Contains(shown, token) || strings.Contains(shown, token[strings.LastIndex(token, "."):]) {
		t.Error("the token is shown")
	}
}

// What a token for another address, for another app, or with no address says; and an address the app wrote wrongly.
func TestCheckAtAnAddress(t *testing.T) {
	_, client := standIn(t)
	app := visitedApp(t, client, agenttest.VisitedAppID, "localhost")
	if _, err := client.VisitApp(t.Context(), agenttest.AgentID, ask(t, app.address, "")); err != nil {
		t.Fatal(err)
	}
	own, err := client.AgentToken(t.Context(), agenttest.AgentID)
	if err != nil {
		t.Fatal(err)
	}
	at := agent.AtAddress
	for _, k := range []struct {
		token, app string
		at         []agent.CheckOption
		want       agent.Kind
	}{
		{app.tokens[0], agenttest.VisitedAppID, []agent.CheckOption{at("https://orders.example")}, agent.KindOtherAddress},
		{app.tokens[0], agenttest.AppID, []agent.CheckOption{at(app.address)}, agent.KindOtherOnty},
		{app.tokens[0], agenttest.VisitedAppID, nil, agent.KindAddressNotNamed},
		{own.Token, agenttest.AppID, []agent.CheckOption{at(app.address)}, agent.KindAddressMissing},
		{own.Token, agenttest.AppID, nil, ""},
	} {
		_, err := client.CheckAgentToken(t.Context(), k.token, k.app, k.at...)
		refusal, refused := errors.AsType[*agent.Error](err)
		if refused != (k.want != "") || refused && (refusal.Kind != k.want || refusal.Code != agent.CodeTokenRefused) {
			t.Errorf("%v, want %s", err, k.want)
		}
	}
	for _, wrong := range []string{"", "orders.example", "http://orders.example"} {
		if _, err := client.CheckAgentToken(t.Context(), own.Token, agenttest.AppID, at(wrong)); err == nil || codeOf(err) != "" {
			t.Errorf("%q is taken for none: %v", wrong, err)
		}
	}
}
