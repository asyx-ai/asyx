package agent

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net"
	"sync"
	"time"

	"asyx.ai/agent/internal/mqtt"
)

const (
	stepTime  = 10 * time.Second // until the connection is accepted, and until the subscription is
	leaveTime = time.Second
	againTime = 2 * time.Second
	keepalive = 1200 // seconds, the longest AWS takes: it leaves long before it would have to ping
)

// How a connection fails.
var (
	errRefused = errors.New("AWS does not take this certificate")
	errLost    = errors.New("no network")
	errSilent  = errors.New("no answer")
)

// connection is the one connection of an identity, under exactly its id. It never connects again by itself.
type connection struct {
	id   string
	ctx  context.Context // the call's: when it ends, nothing is waited for any more
	raw  net.Conn
	tls  stream // TLS over raw; for a key in the chip, raw itself, inside the helper's TLS
	in   *bufio.Reader
	stop func() bool
	gave chan struct{} // closed when the end of the call has ended the read
}

// stream is what a connection speaks MQTT over.
type stream interface {
	io.ReadWriteCloser
	CloseWrite() error
}

// open connects and subscribes.
func (c *Client) open(ctx context.Context, own *identity) (*connection, error) {
	if own.key.chip {
		return c.openThroughHelper(ctx, own)
	}
	dial := c.Dial
	if dial == nil {
		dial = new(net.Dialer).DialContext
	}
	accepted := time.Now().Add(stepTime)
	inTime, cancel := context.WithDeadline(ctx, accepted)
	defer cancel()
	raw, err := dial(inTime, "tcp", net.JoinHostPort(own.endpoint, "443"))
	if err != nil {
		return nil, errLost
	}
	secured := tls.Client(raw, tlsConfig(own))
	l := c.linked(ctx, own, raw, secured, accepted)
	if err := secured.HandshakeContext(inTime); err != nil {
		l.close()
		if certificateAlert(err) {
			return nil, errRefused
		}
		return nil, errLost
	}
	return l.started()
}

// openThroughHelper connects with an agent's key in the chip: the helper opens the TLS connection, and MQTT goes over its stream.
func (c *Client) openThroughHelper(ctx context.Context, own *identity) (*connection, error) {
	accepted := time.Now().Add(stepTime)
	inTime, cancel := context.WithDeadline(ctx, accepted)
	defer cancel()
	raw, err := linkThroughHelper(inTime, c.home(), own)
	if err != nil {
		return nil, err
	}
	return c.linked(ctx, own, raw, raw.(stream), accepted).started()
}

// linked is a connection over raw that is not yet started.
func (c *Client) linked(ctx context.Context, own *identity, raw net.Conn, over stream, accepted time.Time) *connection {
	l := &connection{id: own.id, ctx: ctx, raw: raw, tls: over}
	l.in = bufio.NewReader(l.tls)
	l.gave = make(chan struct{})
	l.stop = context.AfterFunc(ctx, func() { l.giveUp(); close(l.gave) })
	l.until(accepted)
	return l
}

// started connects and subscribes over a connection that stands.
func (l *connection) started() (*connection, error) {
	if err := l.connect(); err != nil {
		l.close()
		return nil, err
	}
	l.until(time.Now().Add(stepTime))
	if err := l.subscribe(); err != nil {
		l.close()
		return nil, err
	}
	end, _ := l.ctx.Deadline()
	l.until(end)
	return l, nil
}

// giveUp ends the read that is being waited for. The connection stays, so that it can say that it leaves.
func (l *connection) giveUp() { l.raw.SetReadDeadline(time.Unix(1, 0)) }

// until limits what follows. A call that ended a moment before would have its giveUp undone, so it is looked at again.
func (l *connection) until(end time.Time) {
	l.raw.SetDeadline(end)
	if l.ctx.Err() != nil {
		l.giveUp()
	}
}

func (l *connection) close() {
	l.stop()
	l.tls.Close()
}

// send does not look at the error: when AWS has closed, the next read says how, and that is what counts.
func (l *connection) send(first byte, parts ...[]byte) { l.tls.Write(mqtt.Packet(first, parts...)) }

// certificateAlert says whether the other side ended TLS because of the certificate. Go has no exported type for it.
func certificateAlert(err error) bool {
	var remote *net.OpError
	if !errors.As(err, &remote) || remote.Op != "remote error" {
		return false
	}
	switch remote.Err.Error() {
	case "tls: bad certificate", "tls: unsupported certificate", "tls: revoked certificate", "tls: expired certificate", "tls: unknown certificate", "tls: certificate required":
		return true
	}
	return false
}

// why tells a refusal from a lost network, once TLS stands: AWS says no by closing the connection. With TLS 1.3 its alert about the
// certificate comes only here, after the handshake.
func why(err error) error {
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || certificateAlert(err) {
		return errRefused
	}
	return errLost
}

func (l *connection) connect() error {
	const clean = 2
	l.send(mqtt.Connect, mqtt.Text("MQTT"), []byte{4, clean}, mqtt.Number(keepalive), mqtt.Text(l.id))
	first, body, err := mqtt.Read(l.in)
	switch {
	case err != nil:
		return why(err)
	case first != mqtt.ConnAck || len(body) != 2 || body[1] == 3: // 3: server unavailable
		return errLost
	case body[1] != 0:
		return errRefused
	}
	return nil
}

func (l *connection) subscribe() error {
	l.send(mqtt.Subscribe, mqtt.Number(1), mqtt.Text(own(l.id)+"evt/#"), []byte{1})
	for {
		first, body, err := mqtt.Read(l.in)
		switch {
		case err != nil:
			return why(err)
		case first != mqtt.SubAck: // a message that came before
		case len(body) != 3:
			return errLost
		case body[2] == 128:
			return errRefused
		default:
			return nil
		}
	}
}

// ask sends one question and gives the first answer to it. What comes after it finds nobody.
func (l *connection) ask(command string, message map[string]any) (map[string]any, error) {
	question := map[string]any{"type": "identity_" + command, "v": 1}
	maps.Copy(question, message)
	instance := "sdk-" + rand.Text()
	question["instanceId"] = instance
	payload, err := json.Marshal(question)
	if err != nil {
		return nil, errors.New("agent: the message cannot be written as JSON")
	}
	l.send(mqtt.Publish|2, mqtt.Text(own(l.id)+"cmd/identity/"+command), mqtt.Number(2), payload)
	for {
		first, body, err := mqtt.Read(l.in)
		if err != nil || first&0xf0 == mqtt.PubAck && len(body) != 2 {
			return nil, errSilent
		}
		if first&0xf0 != mqtt.Publish {
			continue
		}
		topic, id, payload, err := mqtt.Message(first, body)
		if err != nil {
			return nil, errSilent
		}
		if len(id) > 0 {
			l.send(mqtt.PubAck, id)
		}
		answer := object(payload)
		data, ok := answer["data"].(map[string]any)
		if ok && topic == own(l.id)+"evt/ack" && answer["type"] == "identity_ack" && answer["instanceId"] == instance {
			return data, nil
		}
	}
}

// leave says so, and waits a moment until AWS has closed: the next connection has the same name.
func (l *connection) leave() {
	if !l.stop() {
		<-l.gave // or its giveUp would end the wait below
	}
	l.raw.SetDeadline(time.Now().Add(leaveTime))
	l.send(mqtt.Disconnect)
	l.tls.CloseWrite()
	io.Copy(io.Discard, l.tls)
	l.close()
}

func own(id string) string { return "asyx/agents/clients/" + id + "/" }

// turns has one place for each id: AWS keeps one connection for it, whichever Client asks and by whatever path its folder is reached.
var turns sync.Map

// ask reads the identity, waits for its turn, and asks once. A refused connection is tried again for a while. silent is the refusal
// for an answer that did not come.
func (c *Client) ask(ctx context.Context, k *kind, id, command string, message map[string]any, silent *Error) (map[string]any, error) {
	ctx, cancel := withEnd(ctx)
	defer cancel()
	identity, err := c.identity(ctx, k, id)
	if err != nil {
		return nil, err
	}
	place, _ := turns.LoadOrStore(identity.id, make(chan struct{}, 1))
	turn := place.(chan struct{})
	select {
	case turn <- struct{}{}:
		defer func() { <-turn }()
	case <-ctx.Done():
		return nil, ended(ctx, silent)
	}

	question := map[string]any{"requestId": "go-" + rand.Text()}
	maps.Copy(question, message)
	until := time.Now().Add(c.wait())
	if end, _ := ctx.Deadline(); end.Before(until) {
		until = end
	}
	for first := true; ; first = false {
		// again before each connection: asyx may have replaced the files while this waited
		if identity, err = c.identity(ctx, k, id); err != nil {
			return nil, err
		}
		data, err := c.askWith(ctx, k, identity, command, question)
		switch {
		case err == nil && data["ok"] == true:
			return data, nil
		case err == nil:
			return nil, refusalOf(data)
		case err == errSilent:
			return nil, ended(ctx, silent)
		case err == errLost:
			return nil, ended(ctx, unreachable)
		case err != errRefused:
			return nil, err
		case time.Now().Add(againTime).After(until):
			return nil, ended(ctx, identity.stopped)
		}
		if first && c.OnWait != nil {
			c.OnWait(time.Until(until))
		}
		sleep(ctx, againTime)
	}
}

// askWith asks over one connection of the identity as it was read. When asyx has brought its key from the chip to a file since, the
// helper no longer found the key and nothing was asked yet: the identity is read again, and its file is used.
func (c *Client) askWith(ctx context.Context, k *kind, read *identity, command string, question map[string]any) (map[string]any, error) {
	data, err := c.once(ctx, read, command, question)
	if err == nil || err == errSilent || !read.key.chip || keyPlace(read.id, read.dir) != "file" {
		return data, err
	}
	now, err := c.identity(ctx, k, read.id)
	if err != nil {
		return nil, err
	}
	return c.once(ctx, now, command, question)
}

func (c *Client) once(ctx context.Context, own *identity, command string, question map[string]any) (map[string]any, error) {
	l, err := c.open(ctx, own)
	if err != nil {
		return nil, err
	}
	defer l.leave()
	return l.ask(command, question)
}

func (c *Client) wait() time.Duration {
	switch {
	case c.WaitForAgents < 0:
		return 0
	case c.WaitForAgents == 0:
		return waitTime
	}
	return c.WaitForAgents
}
