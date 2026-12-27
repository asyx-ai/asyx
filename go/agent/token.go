package agent

import (
	"context"
	"errors"
	"slices"
	"time"
)

// AgentToken is an agent's token for its Onty. Token is a secret: whoever has it is this agent to its Onty until it ends.
type AgentToken struct {
	AgentID string
	AppID   string
	// Name is the agent's permanent name, as asyx-agt-7F3A-CB0C82C08359. Empty when Asyx said none.
	Name string
	// Slug is the short name the agent's owner gave it, as it was when Asyx gave the token: the owner may change it at any time. Empty
	// when there is none.
	Slug      string
	Token     string
	ExpiresAt time.Time
	// RenewAt is from when Client.AgentToken asks for a new one, as Asyx gave it.
	RenewAt time.Time
	// Usage says whether Asyx took the usage that went out with this question: "taken" or "refused". Empty when none went out, as with a
	// token that is held.
	Usage string
}

// Usage is the sizes of an Onty's projects, without a name or an id, in whole MB from 0 to 1,000,000,000.
type Usage struct {
	Format   int   `json:"format"`   // 1
	Projects []int `json:"projects"` // one size for each project, at most 1,000; nil is none
	Database int   `json:"database"` // the whole database
}

// TokenOption is something more for Client.AgentToken.
type TokenOption func(*tokenOptions)

type tokenOptions struct{ usage *Usage }

// WithUsage sends the usage inside the question for a token, only when one goes out: a token that is held sends nothing. A usage of
// another shape is an error that names the field, and nothing is sent. One that Asyx refuses never refuses the token.
func WithUsage(usage Usage) TokenOption {
	usage.Projects = append([]int{}, usage.Projects...)
	return func(o *tokenOptions) { o.usage = &usage }
}

const (
	maxSizes = 1000
	maxMB    = 1_000_000_000
)

func (u *Usage) check() error {
	wholeMB := func(n int) bool { return n >= 0 && n <= maxMB }
	switch {
	case u.Format != 1:
		return errors.New("agent: AgentToken needs usage.format to be 1")
	case len(u.Projects) > maxSizes || slices.ContainsFunc(u.Projects, func(n int) bool { return !wholeMB(n) }):
		return errors.New("agent: AgentToken needs usage.projects to be a list of at most 1000 sizes in whole MB")
	case !wholeMB(u.Database):
		return errors.New("agent: AgentToken needs usage.database to be a size in whole MB")
	}
	return nil
}

// request is one question for a token, shared by the calls that come while it is on its way.
type request struct {
	end   time.Time     // the first caller's; after it the question is over and only leaves
	done  chan struct{} // closed when token or err is there
	token AgentToken
	err   error
}

// AgentToken gives the agent's token for its Onty. It is held in memory and given again until its RenewAt; then Asyx is asked for a new
// one, with the agent's own certificate. When Asyx cannot be reached, the held one is given until it ends. Calls for one agent at the
// same time share one question, which has the time and the usage of the first; a caller who cancels leaves it to the others.
//
// An agent that asyx or @asyx/agent has moved to the removed place is refused at once, without asking Asyx: CodeRefused, with
// "agent_removed" or "app_removed" as the Reason.
func (c *Client) AgentToken(ctx context.Context, agentID string, options ...TokenOption) (AgentToken, error) {
	var with tokenOptions
	for _, option := range options {
		option(&with)
	}
	if with.usage != nil {
		if err := with.usage.check(); err != nil {
			return AgentToken{}, err
		}
	}
	key := c.home() + "\x00" + agentID
	refusal := c.removed(agentID)
	if refusal == nil {
		given, err := c.heldOrNew(ctx, key, agentID, with.usage)
		if errors.Is(err, context.Canceled) {
			return AgentToken{}, err
		}
		// once more: the folder may have moved meanwhile, and then what came is of no use
		if refusal = c.removed(agentID); refusal == nil {
			return given, err
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.held, key)
	return AgentToken{}, refusal
}

// heldOrNew gives the token that is held, or asks for a new one.
func (c *Client) heldOrNew(ctx context.Context, key, agentID string, usage *Usage) (AgentToken, error) {
	ctx, cancel := withEnd(ctx)
	defer cancel()
	c.mu.Lock()
	var r *request
	for {
		if t, ok := c.held[key]; ok && c.clock().Before(t.RenewAt) {
			c.mu.Unlock()
			return t, nil
		}
		if errors.Is(ctx.Err(), context.Canceled) {
			c.mu.Unlock()
			return AgentToken{}, ctx.Err()
		}
		r = c.asking[key]
		if r == nil || ctx.Err() != nil || time.Now().Before(r.end) {
			break
		}
		// one whose time is over is only leaving: a new one follows it
		c.mu.Unlock()
		select {
		case <-r.done:
		case <-ctx.Done():
		}
		c.mu.Lock()
	}
	if r == nil {
		end, _ := ctx.Deadline()
		r = &request{end: end, done: make(chan struct{})}
		if c.asking == nil {
			c.asking, c.held = map[string]*request{}, map[string]AgentToken{}
		}
		c.asking[key] = r
		go c.renew(context.WithoutCancel(ctx), key, agentID, usage, r)
	}
	c.mu.Unlock()

	var err error
	select {
	case <-r.done:
		if r.err == nil {
			return r.token, nil
		}
		err = r.err
	case <-ctx.Done():
		err = ended(ctx, noAnswer)
	}
	if refusal, ok := errors.AsType[*Error](err); ok && refusal.Code == CodeUnreachable {
		c.mu.Lock()
		defer c.mu.Unlock()
		if t, ok := c.held[key]; ok && c.clock().Before(t.ExpiresAt) {
			return t, nil
		}
	}
	return AgentToken{}, err
}

// renew asks and holds what came. An agent that may not have a token any more loses the one held too.
func (c *Client) renew(ctx context.Context, key, agentID string, usage *Usage, r *request) {
	ctx, cancel := context.WithDeadline(ctx, r.end)
	defer cancel()
	r.token, r.err = c.askForToken(ctx, agentID, usage)
	c.mu.Lock()
	defer c.mu.Unlock()
	if refusal, ok := errors.AsType[*Error](r.err); ok {
		passing := refusal.Reason == "" || refusal.Reason == "internal_error" || refusal.Reason == "create_in_progress"
		if refusal.Code == CodeAgentStopped || !passing {
			delete(c.held, key)
		}
	} else if r.err == nil {
		held := r.token
		held.Usage = "" // the answer about the usage is of this question alone
		c.held[key] = held
	}
	delete(c.asking, key)
	close(r.done)
}

func (c *Client) askForToken(ctx context.Context, agentID string, usage *Usage) (AgentToken, error) {
	var message map[string]any
	if usage != nil {
		message = map[string]any{"usage": usage}
	}
	data, err := c.ask(ctx, &anAgent, agentID, "token", message, noAnswer)
	if err != nil {
		return AgentToken{}, err
	}
	appID, _ := data["appId"].(string)
	token, _ := data["token"].(string)
	expiresAt, ends := timeIn(data, "expiresAt")
	renewAt, renews := timeIn(data, "renewAt")
	if data["agentId"] != agentID || appID == "" || token == "" || !ends || !renews {
		return AgentToken{}, badAnswer
	}
	given := AgentToken{AgentID: agentID, AppID: appID, Token: token, ExpiresAt: expiresAt, RenewAt: renewAt}
	if name, _ := data["name"].(string); name != "" {
		given.Name = name
		given.Slug, _ = data["slug"].(string)
	}
	if said, _ := data["usage"].(string); usage != nil && (said == "taken" || said == "refused") {
		given.Usage = said // an Asyx from before the usage says nothing of it
	}
	return given, nil
}
