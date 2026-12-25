package agent

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"io"
	"math/big"
	"net/http"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	keysAddress = "https://agents.asyx.ai/.well-known/jwks.json"
	keysKept    = time.Hour
	keysAgain   = 10 * time.Second
	keysTime    = 10 * time.Second
	keysMost    = 200_000 // characters: the whole answer has a few hundred for each key
)

// publishedKeys are Asyx's public keys, read from the one address where it publishes them and kept in memory for an hour.
type publishedKeys struct {
	mu      sync.Mutex
	held    map[string]*rsa.PublicKey // by number; nil for one that cannot be used
	heldAt  time.Time
	lastAt  time.Time // when the last read began
	failed  bool      // how it ended
	reading chan struct{}
}

// Not http.DefaultTransport, which takes a proxy from the environment; @asyx/agent does not.
var network http.RoundTripper = &http.Transport{DisableKeepAlives: true, ForceAttemptHTTP2: true}

// since a time by the clock; a clock that was set back makes it long ago.
func since(now, at time.Time) time.Duration {
	if at.IsZero() || now.Before(at) {
		return 1<<63 - 1
	}
	return now.Sub(at)
}

// publishedKeys gives the keys for a ticket signed with the key of this number. An unknown number makes it read them again, at most once
// in ten seconds, also after a failed read. A number that comes meanwhile is not called wrong, only not checked: its key may be new.
func (c *Client) publishedKeys(ctx context.Context, number string) (map[string]*rsa.PublicKey, error) {
	k := &c.keys
	k.mu.Lock()
	defer k.mu.Unlock()
	fresh := func() bool { return k.held != nil && since(c.clock(), k.heldAt) < keysKept }
	if _, known := k.held[number]; known && fresh() {
		return k.held, nil
	}
	if k.reading == nil && since(c.clock(), k.lastAt) >= keysAgain {
		k.lastAt, k.failed, k.reading = c.clock(), true, make(chan struct{})
		go c.readKeys()
	}
	reading := k.reading
	if reading == nil {
		return nil, keysUnreachable // it read a moment ago
	}
	k.mu.Unlock()
	select {
	case <-reading:
	case <-ctx.Done():
	}
	k.mu.Lock()
	if ctx.Err() != nil {
		return nil, ended(ctx, keysUnreachable)
	}
	if !fresh() || k.failed {
		return nil, keysUnreachable
	}
	return k.held, nil
}

func (c *Client) readKeys() {
	transport := c.Keys
	if transport == nil {
		transport = network
	}
	keys := fetchKeys(transport)
	k := &c.keys
	k.mu.Lock()
	defer k.mu.Unlock()
	if len(keys) > 0 {
		k.held, k.heldAt, k.failed = keys, c.clock(), false
	}
	close(k.reading)
	k.reading = nil
}

// fetchKeys gives nothing when the keys cannot be read.
func fetchKeys(transport http.RoundTripper) map[string]*rsa.PublicKey {
	client := http.Client{Transport: transport, Timeout: keysTime, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	answer, err := client.Get(keysAddress)
	if err != nil {
		return nil
	}
	defer answer.Body.Close()
	body, err := io.ReadAll(io.LimitReader(answer.Body, keysMost*utf8.UTFMax+1))
	if err != nil || answer.StatusCode != http.StatusOK || utf8.RuneCount(body) > keysMost {
		return nil
	}
	list, _ := object(body)["keys"].([]any)
	keys := map[string]*rsa.PublicKey{}
	for _, one := range list {
		jwk, _ := one.(map[string]any)
		number, _ := jwk["kid"].(string)
		if _, twice := keys[number]; number != "" && jwk["kty"] == "RSA" && !twice {
			keys[number] = rsaKey(jwk)
		}
	}
	return keys
}

func rsaKey(jwk map[string]any) *rsa.PublicKey {
	number := func(field string) *big.Int {
		text, _ := jwk[field].(string)
		content, _ := base64.RawURLEncoding.DecodeString(text)
		return new(big.Int).SetBytes(content)
	}
	n, e := number("n"), number("e")
	if n.Sign() == 0 || !e.IsInt64() || e.Int64() < 2 || e.Int64() > 1<<31-1 {
		return nil
	}
	return &rsa.PublicKey{N: n, E: int(e.Int64())}
}
