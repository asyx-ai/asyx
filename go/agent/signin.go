package agent

import (
	"context"
	"net/url"
	"time"
)

const signInPage = "https://www.asyx.ai/www/onty/signin?"

// StartedSignIn is a sign-in that Asyx knows of.
type StartedSignIn struct {
	AppID string
	// Account is the id of the Asyx account this Onty belongs to. Empty when Asyx did not send it; a ticket cannot be checked then.
	Account string
	// ExpiresAt is until when the person can sign in.
	ExpiresAt time.Time
	// SignInAddress is the page to send the browser to. Add state to it first, a random value for this browser: it comes back with the code.
	SignInAddress string
}

// StartSignIn starts a sign-in to an Onty. requestValue is a random value made for this one sign-in: 22 to 128 letters, digits, - or _.
func (c *Client) StartSignIn(ctx context.Context, appID, requestValue string) (StartedSignIn, error) {
	data, err := c.ask(ctx, &onty, appID, "sign_in_start", map[string]any{"requestValue": requestValue}, noAnswerSignIn)
	if err != nil {
		return StartedSignIn{}, err
	}
	expiresAt, ok := timeIn(data, "expiresAt")
	if !ok || data["appId"] != appID {
		return StartedSignIn{}, badAnswer
	}
	account, _ := data["account"].(string)
	address := signInPage + url.Values{"onty": {appID}, "request": {requestValue}}.Encode()
	return StartedSignIn{AppID: appID, Account: account, ExpiresAt: expiresAt, SignInAddress: address}, nil
}

// SignInTicket is Asyx's word on who signed in. Ticket is a secret: check it with CheckSignInTicket at once.
type SignInTicket struct {
	AppID     string
	Ticket    string
	ExpiresAt time.Time
}

// ExchangeSignInCode exchanges the code that the browser brought back for a ticket. A code works once. When no answer came, start the
// sign-in again: the code may be used up. A ticket counts only as the answer of this call, never when a browser or a command brings it.
func (c *Client) ExchangeSignInCode(ctx context.Context, appID, code string) (SignInTicket, error) {
	data, err := c.ask(ctx, &onty, appID, "sign_in_exchange", map[string]any{"code": code}, noAnswerSignIn)
	if err != nil {
		return SignInTicket{}, err
	}
	expiresAt, ok := timeIn(data, "expiresAt")
	ticket, _ := data["ticket"].(string)
	if !ok || ticket == "" || data["appId"] != appID {
		return SignInTicket{}, badAnswer
	}
	return SignInTicket{AppID: appID, Ticket: ticket, ExpiresAt: expiresAt}, nil
}

func timeIn(data map[string]any, field string) (time.Time, bool) {
	text, _ := data[field].(string)
	at, err := time.Parse(time.RFC3339, text)
	return at, err == nil
}
