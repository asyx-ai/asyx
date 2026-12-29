package agent

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// An agent visits an app that accepts agents, whoever's it is. The app shows a small card with its id and its address. The agent reads it,
// asks Asyx for a token for that app and the address it is calling, and sends its request with it.
//
//   - It stops when the card names another address than the one it called, and asks for no token. The address it called goes into the
//     token, so a token that a false site gets is good at that site alone.
//   - The token goes to that one address: over https, or over http to this computer itself. No redirect is followed.
//   - The token is held in memory and is in no error and nothing that VisitApp gives back.

const (
	cardPath = "/.well-known/asyx-app"
	cardMost = 10_000 // bytes; a card has about a hundred
	cardTime = 10 * time.Second
)

// apps is how apps are reached. Not http.DefaultTransport, which takes a proxy from the environment; @asyx/agent does not.
var apps http.RoundTripper = &http.Transport{DisableKeepAlives: true, DisableCompression: true, ForceAttemptHTTP2: true, DialContext: dialApp}

// dialApp connects to an app. A name under localhost is this computer, whatever a name server says.
func dialApp(ctx context.Context, network, address string) (net.Conn, error) {
	var d net.Dialer
	host, port, err := net.SplitHostPort(address)
	if err != nil || host != "localhost" && !strings.HasSuffix(host, ".localhost") {
		return d.DialContext(ctx, network, address)
	}
	c, err := d.DialContext(ctx, network, net.JoinHostPort("127.0.0.1", port))
	if err != nil {
		c, err = d.DialContext(ctx, network, net.JoinHostPort("::1", port))
	}
	return c, err
}

var httpName = regexp.MustCompile("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$") // a method, or the name of a header

// wrong says what a request has that VisitApp cannot send, before a token is asked for. It never says a header's value.
func wrong(request *http.Request) error {
	if request == nil || request.URL == nil || placeOf(request.URL.String()) == (place{}) {
		return errors.New("agent: VisitApp needs url as an https address, or an http one on this computer")
	}
	own := request.Host != "" && request.Host != request.URL.Host
	for name, values := range request.Header { // the map may have names in any letters
		own = own || strings.EqualFold(name, "Authorization") || strings.EqualFold(name, "Host")
		for _, value := range values {
			if !httpName.MatchString(name) || strings.ContainsFunc(value, func(r rune) bool { return r < ' ' && r != '\t' || r == 0x7f }) {
				return errors.New("agent: VisitApp needs headers with names and values that HTTP takes")
			}
		}
	}
	if own {
		return errors.New("agent: VisitApp needs the request without Authorization and Host: it sets them itself")
	}
	if request.Method != "" && !httpName.MatchString(request.Method) {
		return errors.New("agent: VisitApp needs method as HTTP takes it")
	}
	return nil
}

// VisitApp sends a request as the agent to an app that accepts agents, its owner's or anybody else's. It reads the app's card at the
// address of the request, asks Asyx for a token for that app and that address, and sends the request with it. The app decides whether it
// lets the agent in: its answer is given whatever its status is, and whoever gets it closes its Body.
//
// The address is https, or http on this computer (localhost, a name under it, 127.0.0.1, [::1]); any other is an error, and so is a
// request that has an Authorization header or another Host of its own, or a method or header that HTTP does not take. A card that names another address is CodeOtherAddress, and no token is
// asked for. No redirect is followed. The token is held in memory until Asyx says to ask again; an app that answers 401 gets a new one at the next
// visit. ctx is for the whole visit, the Body too; when it has no end, the head of the answer is waited for one minute.
func (c *Client) VisitApp(ctx context.Context, agentID string, request *http.Request) (*http.Response, error) {
	if err := wrong(request); err != nil {
		if request != nil && request.Body != nil {
			request.Body.Close()
		}
		return nil, err
	}
	to := placeOf(request.URL.String())
	ctx, cancel := context.WithCancel(ctx)
	late := func() bool { return true }
	if _, limited := ctx.Deadline(); !limited {
		late = time.AfterFunc(callTime, cancel).Stop
	}
	answer, err := c.visit(ctx, agentID, to, request)
	if inTime := late(); err != nil || !inTime {
		if err == nil {
			answer.Body.Close()
		}
		if err == nil || !inTime && errors.Is(err, context.Canceled) {
			err = appUnreachable
		}
		cancel()
		return nil, err
	}
	answer.Request = request // the caller's own, which has no token
	answer.Body = &visited{answer.Body, cancel}
	return answer, nil
}

// visited is the body of an app's answer; the visit ends with it.
type visited struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (v *visited) Close() error { defer v.cancel(); return v.ReadCloser.Close() }

func (c *Client) visit(ctx context.Context, agentID string, to place, request *http.Request) (*http.Response, error) {
	key := c.home() + "\x00" + agentID + "\x00" + to.String()
	given, err := c.tokenFor(ctx, key, agentID, question{door: to})
	if err != nil {
		if request.Body != nil { // as http.Client does: once sent, the transport closes it
			request.Body.Close()
		}
		return nil, err
	}
	send := request.Clone(ctx)
	if send.Header == nil {
		send.Header = http.Header{}
	}
	send.URL.Scheme, send.URL.Host, send.Host, send.RequestURI = to.scheme, to.host, to.host, ""
	send.Header.Set("Authorization", "Bearer "+given.Token)
	answer, err := c.toApp(send)
	if err == nil && answer.StatusCode == http.StatusUnauthorized { // the app does not take it: the next visit asks for a new one
		c.mu.Lock()
		if c.held[key].Token == given.Token {
			delete(c.held, key)
		}
		c.mu.Unlock()
	}
	return answer, err
}

// toApp sends a request to an app and gives the head of its answer. The error never says the cause, which could say what was sent.
func (c *Client) toApp(request *http.Request) (*http.Response, error) {
	transport := c.Apps
	if transport == nil {
		transport = apps
	}
	answer, err := transport.RoundTrip(request)
	if err != nil {
		return nil, ended(request.Context(), appUnreachable)
	}
	return answer, nil
}

// cardAt gives the id of the app at an address, from its card.
func (c *Client) cardAt(ctx context.Context, to place) (string, error) {
	inTime, cancel := context.WithTimeout(ctx, cardTime)
	defer cancel()
	request, err := http.NewRequestWithContext(inTime, http.MethodGet, to.String()+cardPath, nil)
	if err != nil {
		return "", appUnreachable
	}
	request.Header.Set("Accept", "application/json")
	answer, err := c.toApp(request)
	if err != nil {
		return "", err
	}
	defer answer.Body.Close()
	body, err := io.ReadAll(io.LimitReader(answer.Body, cardMost+1))
	if errors.Is(ctx.Err(), context.Canceled) {
		return "", ctx.Err()
	}
	card := object(body)
	app, _ := card["app"].(string)
	named, _ := card["address"].(string)
	address := placeOf(named)
	switch {
	case err != nil || answer.StatusCode != http.StatusOK || len(body) > cardMost || !onty.id.MatchString(app) || address == place{}:
		return "", noCard
	case address != to:
		return "", otherAddress
	}
	return app, nil
}
