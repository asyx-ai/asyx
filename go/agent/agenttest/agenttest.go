// Package agenttest is a stand-in for Asyx, so that tests run without an account and without a network. It has one Onty with one agent in
// a home folder of its own, starts sign-ins, plays the page at asyx.ai, and signs tickets and tokens with a key made in this process.
// Asyx never publishes that key, so nothing of it passes as real.
package agenttest

import (
	"bytes"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"asyx.ai/agent"
	"asyx.ai/agent/internal/broker"
)

// What the stand-in has. The account and the person are Account.
const (
	AppID      = "app_00000000000A"
	AgentID    = "agent_00000000000B"
	ComputerID = "cli_00000000000C"
	AgentName  = "asyx-agt-0000-00000000000B" // it has no slug
	Account    = "stand-in"
	Email      = "owner@example.com"
	// VisitedAppID is an app of another account, which the agent may visit at any address: Client.VisitApp gets a token for it.
	VisitedAppID = "app_BBBBBBBBBBBB"
)

const keyNumber = "stand-in"

// StandIn plays Asyx.
type StandIn struct {
	// Home is its folder, with the .asyx folder in it.
	Home string

	broker *broker.Broker
	key    *rsa.PrivateKey

	mu            sync.Mutex
	reason, words string
	stopped       bool
	usageRefused  bool
	started       map[string]time.Time // by request value: until when
	codes         map[string]string    // the request value of a code
	questions     int
}

// New makes a stand-in. Close it at the end.
func New() (*StandIn, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, err
	}
	b, err := broker.New()
	if err != nil {
		return nil, err
	}
	s := &StandIn{broker: b, key: key, started: map[string]time.Time{}, codes: map[string]string{}}
	b.Next = s.next
	if s.Home, err = os.MkdirTemp("", "asyx-stand-in-"); err == nil {
		err = errors.Join(s.keep("apps", "app.json", AppID), s.keep("agents", "agent.json", AgentID))
	}
	if err != nil {
		s.Close()
		return nil, err
	}
	return s, nil
}

// Close stops it and removes its folder.
func (s *StandIn) Close() {
	s.broker.Close()
	if s.Home != "" {
		os.RemoveAll(s.Home)
	}
}

// Client gives a client whose Asyx is this stand-in.
func (s *StandIn) Client() *agent.Client {
	return &agent.Client{Home: s.Home, WaitForAgents: -1, Dial: s.broker.Dial, Keys: published{s}}
}

// Refuse refuses every question from now on with this reason and these words. An empty reason ends it.
func (s *StandIn) Refuse(reason, words string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reason, s.words = reason, words
}

// RefuseUsage answers "refused" to the usage that comes with a question for a token, which is given all the same. Else it is "taken".
func (s *StandIn) RefuseUsage(refused bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.usageRefused = refused
}

// StopCertificates makes AWS take no certificate, as after a removal.
func (s *StandIn) StopCertificates(stopped bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = stopped
}

// Questions gives how many questions came.
func (s *StandIn) Questions() int { s.mu.Lock(); defer s.mu.Unlock(); return s.questions }

var value = regexp.MustCompile(`^[A-Za-z0-9_-]{22,128}$`)

// OpenSignInPage plays the page at asyx.ai, where the owner is signed in: it takes the address of StartSignIn with state added, and gives
// what the browser brings back.
func (s *StandIn) OpenSignInPage(address string) (code, state string, err error) {
	to, err := url.Parse(address)
	if err != nil {
		return "", "", errors.New("the page at asyx.ai does not sign in: bad_request")
	}
	q := to.Query()
	request, state := q.Get("request"), q.Get("state")
	if to.Host != "www.asyx.ai" || to.Path != "/www/onty/signin" || q.Get("onty") != AppID || !value.MatchString(request) || !value.MatchString(state) {
		return "", "", errors.New("the page at asyx.ai does not sign in: bad_request")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !time.Now().Before(s.started[request]) {
		return "", "", errors.New("the page at asyx.ai does not sign in: not_started")
	}
	code = rand.Text()
	s.codes[code] = request
	return code, state, nil
}

// keep writes the files of an identity, as the asyx command does.
func (s *StandIn) keep(folder, file, id string) error {
	certificate, key, err := s.broker.Identity(id)
	if err != nil {
		return err
	}
	dir := filepath.Join(s.Home, ".asyx", folder, id)
	err = os.MkdirAll(dir, 0o700)
	for name, text := range map[string]string{
		file: `{"status":"active"}`, "manifest.json": `{"endpoint":"` + broker.Endpoint + `"}`,
		"private.pem.key": key, "device.pem.crt": certificate, "AmazonRootCA1.pem": s.broker.Root,
	} {
		err = errors.Join(err, os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600))
	}
	return err
}

func (s *StandIn) next() broker.Step {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return broker.Step{At: "connect", Does: "close"}
	}
	return broker.Step{Answers: func(q broker.Question) []broker.Answer {
		payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": s.answer(q)})
		return []broker.Answer{{Topic: "asyx/agents/clients/" + q.ID + "/evt/ack", Payload: payload}}
	}}
}

func (s *StandIn) answer(q broker.Question) map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.questions++
	no := func(reason, words string) map[string]any {
		return map[string]any{"ok": false, "error": reason, "message": words}
	}
	if s.reason != "" {
		return no(s.reason, s.words)
	}
	now := time.Now()
	at := func(t time.Time) string { return t.UTC().Format(time.RFC3339) }
	command := q.Topic[strings.LastIndex(q.Topic, "/")+1:]
	switch {
	case q.ID == AppID && command == "return_address":
		return map[string]any{"ok": true, "appId": AppID, "returnAddress": q.Message["returnAddress"]}
	case q.ID == AppID && command == "sign_in_start":
		request, _ := q.Message["requestValue"].(string)
		if !value.MatchString(request) {
			return no("bad_request_value", "The sign-in's request value must be 22 to 128 letters, digits, - or _. No sign-in was started.")
		}
		s.started[request] = now.Add(5 * time.Minute)
		return map[string]any{"ok": true, "appId": AppID, "account": Account, "expiresAt": at(now.Add(5 * time.Minute))}
	case q.ID == AppID && command == "sign_in_exchange":
		code, _ := q.Message["code"].(string)
		request, given := s.codes[code]
		delete(s.codes, code)
		if !given || !now.Before(s.started[request]) {
			return no("code_not_valid", "This sign-in code does not work: it was used, it has ended, or it was not made for a sign-in that this Onty started. Start the sign-in again.")
		}
		delete(s.started, request)
		ends := now.Add(2 * time.Minute)
		return map[string]any{"ok": true, "appId": AppID, "expiresAt": at(ends), "ticket": s.sign(map[string]any{"use": "person", "sub": Account, "email": Email, "amr": []string{"passkey"}, "auth_time": now.Unix() - 60, "request": request}, now, ends)}
	case q.ID == AgentID && command == "token" && q.Message["app"] != nil:
		app, door := q.Message["app"], q.Message["door"]
		if app == AppID {
			return no("app_takes_no_visits", "Apps of this kind take no visits from agents yet. No token was given.")
		} else if app != VisitedAppID {
			return no("app_not_found", "No app that accepts agents has this id. No token was given.")
		}
		ends := now.Add(5 * time.Minute)
		return map[string]any{"ok": true, "agentId": AgentID, "appId": app, "door": door, "name": AgentName, "slug": nil, "expiresAt": at(ends), "renewAt": at(now.Add(4 * time.Minute)),
			"token": s.sign(map[string]any{"use": "agent", "aud": app, "door": door, "sub": AgentID, "computer": ComputerID, "name": AgentName, "home": AppID, "same_account": false}, now, ends)}
	case q.ID == AgentID && command == "token":
		ends := now.Add(12 * time.Hour)
		given := map[string]any{"ok": true, "agentId": AgentID, "appId": AppID, "name": AgentName, "slug": nil, "expiresAt": at(ends), "renewAt": at(now.Add(6 * time.Hour)), "token": s.sign(map[string]any{"use": "agent", "sub": AgentID, "computer": ComputerID, "name": AgentName, "home": AppID, "same_account": true}, now, ends)}
		if _, sent := q.Message["usage"]; sent {
			given["usage"] = "taken"
			if s.usageRefused {
				given["usage"] = "refused"
			}
		}
		return given
	}
	return no("unknown_command", "Asyx does not know this command. Update asyx and try again.")
}

func (s *StandIn) sign(claims map[string]any, from, to time.Time) string {
	claims["iss"], claims["account"] = "https://agents.asyx.ai", Account
	if claims["aud"] == nil {
		claims["aud"] = AppID
	}
	claims["iat"], claims["exp"], claims["jti"] = from.Unix(), to.Unix(), rand.Text()
	part := func(v any) string { text, _ := json.Marshal(v); return base64.RawURLEncoding.EncodeToString(text) }
	body := part(map[string]string{"alg": "RS256", "typ": "JWT", "kid": keyNumber}) + "." + part(claims)
	sum := sha256.Sum256([]byte(body))
	signature, _ := rsa.SignPKCS1v15(nil, s.key, crypto.SHA256, sum[:])
	return body + "." + base64.RawURLEncoding.EncodeToString(signature)
}

// published answers the address of the public keys with the stand-in's own.
type published struct{ s *StandIn }

func (p published) RoundTrip(r *http.Request) (*http.Response, error) {
	text := base64.RawURLEncoding.EncodeToString
	e := big.NewInt(int64(p.s.key.E)).Bytes()
	body, err := json.Marshal(map[string]any{"keys": []any{map[string]any{"kty": "RSA", "alg": "RS256", "use": "sig", "kid": keyNumber, "n": text(p.s.key.N.Bytes()), "e": text(e)}}})
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(body)), Header: http.Header{}, Request: r}, err
}
