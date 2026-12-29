// Package agent is for a program that is an app which accepts agents, or that works for an agent: an agent visits an app with it, and
// the app checks who the agent is. For Onty it also signs a person in. What it keeps to is written in packages/agent-contract, where this module is made.
//
// It is published only on the owner's word; README.md shows how it is used. It only reads under ~/.asyx, prints nothing, and
// keeps tokens and keys in memory alone.
package agent

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"regexp"
	"sync"
	"time"
)

// Client makes the calls. The zero value is ready for use. A process needs one: the tokens and the public keys it holds are its own.
// It may be used by several goroutines at once; its fields are set before the first call.
type Client struct {
	// Home is the folder that has .asyx in it. Empty: the user's home folder.
	Home string
	// WaitForAgents is how long a refused connection is tried again, because AWS needs a moment after a change. Zero: 20 seconds.
	// Negative: not at all.
	WaitForAgents time.Duration
	// OnWait is called once, when that waiting starts.
	OnWait func(atMost time.Duration)
	// Dial opens the connection to AWS IoT. Nil: the network. Tests use it.
	Dial func(ctx context.Context, network, address string) (net.Conn, error)
	// Keys reads the published keys. Nil: the network. Tests use it.
	Keys http.RoundTripper
	// Apps reaches the apps that VisitApp calls. Nil: the network. Tests use it. It must follow no redirect.
	Apps http.RoundTripper

	now func() time.Time // the clock; nil: time.Now

	mu     sync.Mutex
	held   map[string]AgentToken // by home folder and agent, and by the address for a visit
	asking map[string]*request   // the question on its way
	keys   publishedKeys
}

const (
	callTime = 60 * time.Second // when the caller's context has no end
	waitTime = 20 * time.Second
)

// clock gives the time of day without Go's monotonic reading, which stands still while a Mac sleeps.
func (c *Client) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now().Round(0)
}

func (c *Client) home() string {
	if c.Home != "" {
		return c.Home
	}
	home, _ := os.UserHomeDir() // without one nothing is found there
	return home
}

func withEnd(ctx context.Context) (context.Context, context.CancelFunc) {
	if _, ok := ctx.Deadline(); ok {
		return context.WithCancel(ctx)
	}
	return context.WithTimeout(ctx, callTime)
}

// ended says why a call is over: the caller's own word when they cancelled it, else the refusal for a time that ran out.
func ended(ctx context.Context, refusal *Error) error {
	if errors.Is(ctx.Err(), context.Canceled) {
		return ctx.Err()
	}
	return refusal
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-time.After(d):
	case <-ctx.Done():
	}
}

var commandName = regexp.MustCompile(`^[a-z_]{1,40}$`)

// AskAsApp asks Asyx one question as an app, with the app's own certificate: it connects, asks, takes the answer and leaves. It
// gives Asyx's answer; a refusal is an *Error. Two calls for one app in this process wait for each other.
func (c *Client) AskAsApp(ctx context.Context, appID, command string, message map[string]any) (map[string]any, error) {
	if !commandName.MatchString(command) {
		return nil, errors.New("agent: AskAsApp needs a command of small letters and underscores")
	}
	return c.ask(ctx, &onty, appID, command, message, noAnswer)
}
