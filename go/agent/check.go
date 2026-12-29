package agent

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"math"
	"strings"
	"time"
)

const (
	issuer     = "https://agents.asyx.ai"
	ticketLife = 120 // seconds
	clockOff   = 30  // seconds that this computer's clock may be off
)

// one table keyed by kind; the check names the kind, and the sentence comes from here
var sentence = map[Kind]string{
	KindNotATicket:       "not a ticket",
	KindNotAToken:        "not a token",
	KindKeyNotPublished:  "no published key signed it",
	KindSignatureWrong:   "the signature is wrong",
	KindIssuerWrong:      "another issuer",
	KindNotForAPerson:    "not for a person",
	KindNotForAnAgent:    "not for an agent",
	KindOtherOnty:        "for another Onty",
	KindOtherAddress:     "for another address",
	KindAddressNotNamed:  "it names an address, and this app has named none",
	KindAddressMissing:   "it names no address",
	KindOtherAccount:     "for another account",
	KindOtherSignIn:      "for another sign-in",
	KindLifeWrong:        "its life is not two minutes",
	KindFromTheFuture:    "it is from the future",
	KindEnded:            "it has ended",
	KindPersonIncomplete: "it does not say who signed in, how and when",
}

// forAnotherApp is said of an agent's token for another app than the one that checks it; of a person's ticket it is another Onty, since only
// Onty signs people in. The kind is the same.
const forAnotherApp = "for another app"

// SignIn is what a person's ticket must be for.
type SignIn struct {
	AppID string
	// Account is the one StartSignIn gave at this Onty's first sign-in.
	Account string
	// RequestValue is the value given to StartSignIn for this sign-in.
	RequestValue string
}

// Person is who signed in.
type Person struct {
	ID      string
	Email   string
	Account string
	// How is "passkey" or "email".
	How string
	// SignedInAt is when the person signed in at asyx.ai. It can be earlier than this sign-in to the Onty.
	SignedInAt time.Time
}

// CheckSignInTicket checks a ticket in full: signed by Asyx, for a person, for this Onty, its account and this one sign-in, and not
// ended. It cannot know whether a request value was used before: forget the value, in one step, with the first ticket it accepts.
func (c *Client) CheckSignInTicket(ctx context.Context, ticket string, expected SignIn) (Person, error) {
	switch "" {
	case expected.AppID:
		return Person{}, errors.New("agent: CheckSignInTicket needs AppID")
	case expected.Account:
		return Person{}, errors.New("agent: CheckSignInTicket needs Account")
	case expected.RequestValue:
		return Person{}, errors.New("agent: CheckSignInTicket needs RequestValue")
	}
	t := takeApart(ticket)
	keys, err := c.signers(ctx, t)
	if err != nil {
		return Person{}, err
	}
	person, kind := t.person(keys, expected, c.clock().Unix())
	if kind != "" {
		return Person{}, &Error{Code: CodeTicketRefused, Message: "This ticket is not accepted: " + sentence[kind] + ".", Kind: kind}
	}
	return person, nil
}

// Agent is which agent a token belongs to.
type Agent struct {
	ID         string
	AppID      string
	Account    string
	ComputerID string
	// Name is the agent's permanent name, as asyx-agt-7F3A-CB0C82C08359. Empty in a token that says none.
	Name string
	// Home is the id of the app the agent belongs to. Empty when it has none.
	Home string
	// Slug is the short name its owner gave it, only for an agent of the app's own account.
	Slug string
	// SameAccount says that the agent and the app are of one Asyx account. False in a token that does not say it.
	SameAccount bool
}

// CheckOption is something more for Client.CheckAgentToken.
type CheckOption func(*checkOptions)

type checkOptions struct{ address *string }

// AtAddress names the app's own address, the one on its card, for tokens of agents that visit it. Take it from the settings of the app and
// never from the request.
func AtAddress(address string) CheckOption {
	return func(o *checkOptions) { o.address = &address }
}

// CheckAgentToken checks an agent's token: signed by Asyx, for an agent, for this app, and not ended. It says who the agent is and lets
// nobody in: whom the app lets in is the app's to decide.
//
// With AtAddress it takes only a token for that address, of an agent that visits the app. Without it, it takes only a token that names no
// address, of an agent of the app's own.
func (c *Client) CheckAgentToken(ctx context.Context, token, appID string, options ...CheckOption) (Agent, error) {
	if appID == "" {
		return Agent{}, errors.New("agent: CheckAgentToken needs the app's id")
	}
	var with checkOptions
	for _, option := range options {
		option(&with)
	}
	var at place
	if with.address != nil {
		if at = placeOf(*with.address); at == (place{}) {
			return Agent{}, errors.New("agent: CheckAgentToken needs the app's address as an https address, or an http one on this computer")
		}
	}
	if strings.Count(token, ".") == 1 {
		token += "." // no signature at all is as an empty one
	}
	t := takeApart(token)
	keys, err := c.signers(ctx, t)
	if err != nil {
		return Agent{}, err
	}
	agent, kind := t.agent(keys, appID, at, c.clock())
	if kind != "" {
		why := sentence[kind]
		if kind == KindOtherOnty {
			why = forAnotherApp
		}
		return Agent{}, &Error{Code: CodeTokenRefused, Message: "This token is not accepted: " + why + ".", Kind: kind}
	}
	return agent, nil
}

// signed is a ticket or a token, taken apart and not yet believed.
type signed struct {
	parts          []string
	header, claims map[string]any // nil when they are no JSON object
}

func takeApart(text string) signed {
	t := signed{parts: strings.Split(text, ".")}
	if len(t.parts) > 1 {
		t.header, t.claims = part(t.parts[0]), part(t.parts[1])
	}
	return t
}

func part(text string) map[string]any {
	content, err := decode(text)
	if err != nil {
		return nil
	}
	return object(content)
}

// decode reads base64url as JWTs have it. Go's own decoder passes over line breaks.
func decode(text string) ([]byte, error) {
	if strings.ContainsAny(text, "\r\n") {
		return nil, errors.New("a line break")
	}
	return base64.RawURLEncoding.DecodeString(text)
}

// keyNumber is the number of the key it says it was signed with, or empty when no published key can have signed it.
func (t signed) keyNumber() string {
	number, _ := t.header["kid"].(string)
	if len(t.parts) != 3 || t.header["alg"] != "RS256" {
		return ""
	}
	return number
}

// signers are the published keys; none, without reading them, for what names no key.
func (c *Client) signers(ctx context.Context, t signed) (map[string]*rsa.PublicKey, error) {
	number := t.keyNumber()
	if number == "" {
		return nil, nil
	}
	return c.publishedKeys(ctx, number)
}

// by says why no published key signed it, or nothing.
func (t signed) by(keys map[string]*rsa.PublicKey) Kind {
	key, published := keys[t.keyNumber()]
	if !published {
		return KindKeyNotPublished
	}
	signature, err := decode(t.parts[2])
	sum := sha256.Sum256([]byte(t.parts[0] + "." + t.parts[1]))
	if err != nil || key == nil || rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], signature) != nil {
		return KindSignatureWrong
	}
	if t.claims["iss"] != issuer {
		return KindIssuerWrong
	}
	return ""
}

func (t signed) person(keys map[string]*rsa.PublicKey, expected SignIn, now int64) (person Person, kind Kind) {
	if len(t.parts) != 3 || t.header == nil || t.claims == nil {
		return Person{}, KindNotATicket
	}
	if kind := t.by(keys); kind != "" {
		return Person{}, kind
	}
	issued, isTime := whole(t.claims["iat"])
	ends, hasEnd := whole(t.claims["exp"])
	switch {
	case t.claims["use"] != "person":
		return Person{}, KindNotForAPerson
	case t.claims["aud"] != expected.AppID:
		return Person{}, KindOtherOnty
	case t.claims["account"] != expected.Account:
		return Person{}, KindOtherAccount
	case t.claims["request"] != expected.RequestValue:
		return Person{}, KindOtherSignIn
	case !isTime || !hasEnd || ends-issued != ticketLife:
		return Person{}, KindLifeWrong
	case issued > now+clockOff:
		return Person{}, KindFromTheFuture
	case ends <= now-clockOff:
		return Person{}, KindEnded
	}
	id, _ := t.claims["sub"].(string)
	email, _ := t.claims["email"].(string)
	number, _ := t.claims["jti"].(string)
	signedIn, isTime := whole(t.claims["auth_time"])
	var how string
	if ways, _ := t.claims["amr"].([]any); len(ways) == 1 {
		how, _ = ways[0].(string)
	}
	if id == "" || email == "" || number == "" || how != "passkey" && how != "email" || !isTime || signedIn > issued {
		return Person{}, KindPersonIncomplete
	}
	return Person{ID: id, Email: email, Account: expected.Account, How: how, SignedInAt: time.Unix(signedIn, 0).UTC()}, ""
}

func (t signed) agent(keys map[string]*rsa.PublicKey, appID string, at place, now time.Time) (agent Agent, kind Kind) {
	if t.header == nil || t.claims == nil {
		return Agent{}, KindNotAToken
	}
	if kind := t.by(keys); kind != "" {
		return Agent{}, kind
	}
	ends, _ := t.claims["exp"].(float64)
	door, hasDoor := t.claims["door"]
	named := at != place{}
	switch {
	case t.claims["use"] != "agent":
		return Agent{}, KindNotForAnAgent
	case t.claims["aud"] != appID:
		return Agent{}, KindOtherOnty
	case hasDoor && !named:
		return Agent{}, KindAddressNotNamed
	case !hasDoor && named:
		return Agent{}, KindAddressMissing
	case hasDoor && door != at.String():
		return Agent{}, KindOtherAddress
	case ends*1000 <= float64(now.UnixMilli()):
		return Agent{}, KindEnded
	}
	text := func(claim string) string { v, _ := t.claims[claim].(string); return v }
	return Agent{ID: text("sub"), AppID: appID, Account: text("account"), ComputerID: text("computer"), Name: text("name"), Home: text("home"), Slug: text("slug"), SameAccount: t.claims["same_account"] == true}, ""
}

// whole reads a whole number as JSON has it: 120, 120.0 and 1.2e2 are the same.
func whole(v any) (int64, bool) {
	n, ok := v.(float64)
	return int64(n), ok && n == math.Trunc(n) && math.Abs(n) < 1<<53
}
