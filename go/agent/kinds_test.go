package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"asyx.ai/agent/internal/broker"
)

func TestKindConstants(t *testing.T) {
	all := []Kind{
		KindNotATicket, KindNotAToken, KindKeyNotPublished, KindSignatureWrong, KindIssuerWrong,
		KindNotForAPerson, KindNotForAnAgent, KindOtherOnty, KindOtherAccount, KindOtherSignIn,
		KindLifeWrong, KindFromTheFuture, KindEnded, KindPersonIncomplete,
		KindOtherAddress, KindAddressNotNamed, KindAddressMissing,
	}
	want := []string{
		"not_a_ticket", "not_a_token", "key_not_published", "signature_wrong", "issuer_wrong",
		"not_for_a_person", "not_for_an_agent", "other_onty", "other_account", "other_sign_in",
		"life_wrong", "from_the_future", "ended", "person_incomplete",
		"other_address", "address_not_named", "address_missing",
	}
	seen := map[Kind]bool{}
	for i, k := range all {
		if string(k) != want[i] {
			t.Errorf("constant %d is %q, want %q", i, k, want[i])
		}
		if seen[k] {
			t.Errorf("%s is twice", k)
		}
		seen[k] = true
	}
	if len(all) != 17 || len(seen) != 17 {
		t.Errorf("%d kinds, %d different", len(all), len(seen))
	}
}

type failKeys struct{}

func (failKeys) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("closed")
}

func TestNoKindForOtherCodes(t *testing.T) {
	var tickets struct {
		Cases []struct {
			Call map[string]struct{ Ticket, AppID, Account, RequestValue string }
		}
	}
	readCases(t, "person-ticket.json", &tickets)
	good := tickets.Cases[0].Call["check_ticket"]
	c := &Client{Keys: failKeys{}}
	_, err := c.CheckSignInTicket(context.Background(), good.Ticket, SignIn{AppID: good.AppID, Account: good.Account, RequestValue: good.RequestValue})
	refusal, ok := errors.AsType[*Error](err)
	if !ok || refusal.Code != CodeKeysUnreachable || refusal.Kind != "" {
		t.Fatalf("keys that cannot be read: %#v", err)
	}

	b, who, dir := brokerWith(t, "{}")
	b.Next = func() broker.Step {
		return broker.Step{Answers: func(q broker.Question) []broker.Answer {
			instance, _ := q.Message["instanceId"].(string)
			payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": instance, "data": map[string]any{"ok": false, "error": "added_later", "message": "Not today."}})
			return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
		}}
	}
	_, err = (&Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}).StartSignIn(context.Background(), who.ID, "request-value_AAAAAAAAAAAA")
	refusal, ok = errors.AsType[*Error](err)
	if !ok || refusal.Code != CodeRefused || refusal.Reason != "added_later" || refusal.Message != "Not today." || refusal.Kind != "" {
		t.Fatalf("a refusal that Asyx sent: %#v", err)
	}
}

func TestKindHoldsNothing(t *testing.T) {
	fixed := map[Kind]bool{
		KindNotATicket: true, KindNotAToken: true, KindKeyNotPublished: true, KindSignatureWrong: true, KindIssuerWrong: true,
		KindNotForAPerson: true, KindNotForAnAgent: true, KindOtherOnty: true, KindOtherAccount: true, KindOtherSignIn: true,
		KindLifeWrong: true, KindFromTheFuture: true, KindEnded: true, KindPersonIncomplete: true,
	}
	var published struct{ Keys map[string]json.RawMessage }
	readCases(t, "keys.json", &published)

	shown := func(t *testing.T, signed, words string, err error) {
		t.Helper()
		refusal, ok := errors.AsType[*Error](err)
		if !ok {
			t.Fatalf("got %v, want a refusal", err)
		}
		if refusal.Code != CodeTicketRefused && refusal.Code != CodeTokenRefused {
			return
		}
		if !fixed[refusal.Kind] {
			t.Errorf("kind %q is not one of the fixed codes", refusal.Kind)
		}
		if refusal.Message != words {
			t.Errorf("the sentence is %q, want %q", refusal.Message, words)
		}
		// the error holds its code, the case's sentence and a fixed kind, and nothing else
		bare := &Error{Code: refusal.Code, Message: words, Kind: refusal.Kind}
		for _, form := range []string{"%v", "%+v", "%#v"} {
			if got, want := fmt.Sprintf(form, refusal), fmt.Sprintf(form, bare); got != want {
				t.Errorf("printed with %s the error is %q, want %q", form, got, want)
			}
		}
		text := fmt.Sprintf("%v\n%+v\n%#v", refusal, refusal, refusal)
		// a value that is itself part of the fixed words (for example the claim "person") shows nothing of this ticket
		fixedWords := func(v string) bool {
			if strings.Contains(words, v) || strings.Contains(string(refusal.Code), v) {
				return true
			}
			for k := range fixed {
				if strings.Contains(string(k), v) {
					return true
				}
			}
			return false
		}
		for _, part := range strings.Split(signed, ".") {
			if len(part) >= 6 && !fixedWords(part) && (strings.Contains(string(refusal.Kind), part) || strings.Contains(text, part)) {
				t.Error("a part of the ticket or the token is in the kind or the text of the error")
			}
		}
		if claims := claimsOf(signed); claims != nil {
			walk(claims, func(v string) {
				if len(v) >= 6 && !fixedWords(v) && (strings.Contains(string(refusal.Kind), v) || strings.Contains(text, v)) {
					t.Error("a claim of the ticket or the token is in the kind or the text of the error")
				}
			})
		}
	}

	checked := func(t *testing.T, k shared) {
		c := &Client{now: standsStill(k.Time), Keys: &server{address: address{Status: 200, Keys: k.Keys}, published: published.Keys}}
		for name, a := range k.Call {
			var err error
			switch name {
			case "check_ticket":
				_, err = c.CheckSignInTicket(context.Background(), a.Ticket, SignIn{AppID: a.AppID, Account: a.Account, RequestValue: a.RequestValue})
				if k.Expect.Refusal != nil {
					shown(t, a.Ticket, k.Expect.Refusal.Words, err)
				}
			case "check_agent_token":
				_, err = c.CheckAgentToken(context.Background(), a.Token, a.AppID)
				if k.Expect.Refusal != nil {
					shown(t, a.Token, k.Expect.Refusal.Words, err)
				}
			}
		}
	}

	for _, file := range []string{"person-ticket.json", "agent-token.json"} {
		for _, k := range casesOf(t, file) {
			t.Run(file+": "+k.Name, func(t *testing.T) { checked(t, k) })
		}
	}
	for _, k := range casesOf(t, "published-keys.json") {
		t.Run("published-keys.json: "+k.Name, func(t *testing.T) {
			at := &server{published: published.Keys}
			c := &Client{Keys: at}
			for _, s := range k.Steps {
				c.now = standsStill(k.Time.Add(time.Duration(s.After) * time.Second))
				at.address = s.Address
				a := s.Call["check_ticket"]
				_, err := c.CheckSignInTicket(context.Background(), a.Ticket, SignIn{AppID: a.AppID, Account: a.Account, RequestValue: a.RequestValue})
				if s.Expect.Refusal != nil {
					shown(t, a.Ticket, s.Expect.Refusal.Words, err)
				}
			}
		})
	}
}

func claimsOf(signed string) map[string]any {
	parts := strings.Split(signed, ".")
	if len(parts) < 2 {
		return nil
	}
	return part(parts[1])
}

func walk(v any, see func(string)) {
	switch x := v.(type) {
	case string:
		see(x)
	case []any:
		for _, i := range x {
			walk(i, see)
		}
	case map[string]any:
		for _, i := range x {
			walk(i, see)
		}
	}
}
