// Package broker is a server on this computer that answers as AWS IoT does, for tests: TLS with a client certificate, and the MQTT of
// one question. It can also refuse in each way AWS does, and fail in each way a network does.
package broker

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"math/big"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"asyx.ai/agent/internal/mqtt"
)

// Endpoint is the server's name, as it stands in manifest.json.
const Endpoint = "asyx.example"

// Step is what one connection does. At names the step at which it does something else than AWS when all is well, and Does what: the words
// of packages/agent-contract, section 7. "alert after the handshake" at tls is TLS 1.3's way to refuse a certificate.
type Step struct {
	At, Does string
	InPieces bool
	// ClosesLate is how long it keeps the connection after the client has left.
	ClosesLate time.Duration
	// Answers gives what is sent after a question.
	Answers func(Question) []Answer
}

// Question is what was published, by whom.
type Question struct {
	ID      string // the common name of the certificate
	Topic   string
	QoS     byte
	Retain  bool
	Message map[string]any
}

// Answer is one message to the one who asked.
type Answer struct {
	Topic   string
	Payload []byte
}

// Connection is what one connection brought.
type Connection struct {
	Certificate                                string // as it was sent
	CommonName, Protocol, ClientID, Subscribed string
	Level, Flags                               byte
	Keepalive, SubscribedQoS                   int
	Questions                                  []Question
	Left                                       bool // it said DISCONNECT
}

// Broker is the server.
type Broker struct {
	// Root is the root certificate, in PEM, that belongs beside an identity.
	Root string
	// Next gives what the next connection does.
	Next func() Step

	ca, stranger *authority
	listener     net.Listener
	mu           sync.Mutex
	steps        chan Step
	seen         []*Connection
	open, most   int
}

// New starts a server. Every connection is answered as AWS does until Next says something else.
func New() (*Broker, error) {
	ca, err := newAuthority()
	if err != nil {
		return nil, err
	}
	stranger, err := newAuthority()
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	b := &Broker{Root: ca.pem(), Next: func() Step { return Step{} }, ca: ca, stranger: stranger, listener: listener, steps: make(chan Step, 100)}
	go b.serve()
	return b, nil
}

// Close stops it.
func (b *Broker) Close() { b.listener.Close() }

// Dial leads the endpoint's name to this server.
func (b *Broker) Dial(ctx context.Context, network, address string) (net.Conn, error) {
	if address != Endpoint+":443" {
		return nil, errors.New("another address: " + address)
	}
	step := b.Next()
	if step.At == "reach" {
		return new(net.Dialer).DialContext(ctx, network, "127.0.0.1:1")
	}
	b.steps <- step
	return new(net.Dialer).DialContext(ctx, network, b.listener.Addr().String())
}

// Seen gives what the connections brought, and forgets it. most is how many were open at once, open how many still are.
func (b *Broker) Seen() (seen []*Connection, most, open int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	seen, most = b.seen, b.most
	b.seen, b.most = nil, b.open
	return seen, most, b.open
}

// Open gives how many connections are open.
func (b *Broker) Open() int { b.mu.Lock(); defer b.mu.Unlock(); return b.open }

// Identity makes a key and a certificate for it, in PEM, with the id as its name.
func (b *Broker) Identity(id string) (certificate, key string, err error) {
	own, err := b.ca.issue(id, "")
	if err != nil {
		return "", "", err
	}
	der, err := x509.MarshalPKCS8PrivateKey(own.PrivateKey)
	if err != nil {
		return "", "", err
	}
	return text("CERTIFICATE", own.Certificate[0]), text("PRIVATE KEY", der), nil
}

func (b *Broker) serve() {
	for {
		raw, err := b.listener.Accept()
		if err != nil {
			return
		}
		go b.connection(raw.(*net.TCPConn), <-b.steps)
	}
}

func (b *Broker) count(n int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.open += n
	b.most = max(b.most, b.open)
}

func (b *Broker) connection(raw *net.TCPConn, step Step) {
	b.count(1)
	defer b.count(-1)
	defer raw.Close()
	issuer := b.ca
	if step.Does == "another server" {
		issuer = b.stranger
	}
	name := Endpoint
	if step.Does == "another name" {
		name = "another.example"
	}
	own, err := issuer.issue("aws", name)
	if err != nil {
		return
	}
	roots, others := x509.NewCertPool(), x509.NewCertPool()
	roots.AddCert(b.ca.certificate)
	others.AddCert(b.stranger.certificate)
	config := &tls.Config{
		Certificates: []tls.Certificate{own}, NextProtos: []string{"x-amzn-mqtt-ca"},
		// it names another issuer than the identity's and looks at the certificate itself, so a client that then sends none is found out
		ClientAuth: tls.RequireAnyClientCert, ClientCAs: others,
		VerifyConnection: func(s tls.ConnectionState) error {
			if step.Does == "alert after the handshake" {
				return errors.New("refused")
			}
			_, err := s.PeerCertificates[0].Verify(x509.VerifyOptions{Roots: roots, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageAny}})
			return err
		},
	}
	var stream net.Conn = raw
	if step.At == "tls" {
		if step.Does == "close" {
			raw.Read(make([]byte, 1))
			raw.CloseWrite()
			io.Copy(io.Discard, raw)
			return
		}
		if name, ok := strings.CutPrefix(step.Does, "alert "); ok && alerts[name] != 0 {
			config.MaxVersion = tls.VersionTLS12
			stream = &alerting{Conn: raw, alert: alerts[name]}
		}
	}
	conn := tls.Server(stream, config)
	if conn.Handshake() != nil {
		raw.CloseWrite()
		io.Copy(io.Discard, raw)
		return
	}
	b.speak(raw, conn, step)
}

var alerts = map[string]byte{"bad_certificate": 42, "unsupported_certificate": 43, "certificate_revoked": 44, "certificate_expired": 45, "certificate_unknown": 46, "unknown_ca": 48, "internal_error": 80}

// alerting answers the client's certificate with a fatal alert. In TLS 1.2 an alert is not encrypted before the server's last message, so
// any one can be written as it is.
type alerting struct {
	net.Conn
	alert    byte
	answered bool
}

func (a *alerting) Write(p []byte) (int, error) {
	a.answered = true
	return a.Conn.Write(p)
}

func (a *alerting) Read(p []byte) (int, error) {
	n, err := a.Conn.Read(p)
	if a.answered && err == nil {
		a.Conn.Write([]byte{21, 3, 3, 0, 2, 2, a.alert})
		return 0, errors.New("refused")
	}
	return n, err
}

func (b *Broker) speak(raw *net.TCPConn, conn *tls.Conn, step Step) {
	state := conn.ConnectionState()
	c := &Connection{Certificate: string(state.PeerCertificates[0].Raw), CommonName: state.PeerCertificates[0].Subject.CommonName, Protocol: state.NegotiatedProtocol}
	b.mu.Lock()
	b.seen = append(b.seen, c)
	b.mu.Unlock()
	in := bufio.NewReader(conn)
	for {
		first, body, err := mqtt.Read(in)
		if err != nil {
			time.Sleep(step.ClosesLate)
			conn.Close()
			return
		}
		b.mu.Lock()
		at, reply := c.take(first, body, step)
		b.mu.Unlock()
		if at != "" && at == step.At {
			how, n, _ := strings.Cut(step.Does, " ")
			number, _ := strconv.Atoi(n)
			switch how {
			case "connack":
				conn.Write(mqtt.Packet(mqtt.ConnAck, []byte{0, byte(number)}))
			case "suback":
				conn.Write(mqtt.Packet(mqtt.SubAck, body[:2], []byte{byte(number)}))
			case "close":
				conn.Close()
				return
			case "end":
				raw.CloseWrite()
			case "reset":
				raw.SetLinger(0)
				raw.Close()
				return
			case "not": // not mqtt
				conn.Write([]byte{0x40, 0x01, 0x00, 0x30, 0x01, 0xff})
			}
			continue // nothing
		}
		if step.InPieces && at == "publish" {
			conn.Write(reply[:5])
			time.Sleep(20 * time.Millisecond)
			reply = reply[5:]
		}
		conn.Write(reply)
	}
}

// take notes a packet and gives its name and what AWS answers.
func (c *Connection) take(first byte, body []byte, step Step) (at string, reply []byte) {
	switch first & 0xf0 {
	case mqtt.Connect:
		c.Level, c.Flags, c.Keepalive = body[6], body[7], int(binary.BigEndian.Uint16(body[8:]))
		c.ClientID = string(body[12:])
		return "connect", mqtt.Packet(mqtt.ConnAck, []byte{0, 0})
	case mqtt.Subscribe & 0xf0:
		c.Subscribed, c.SubscribedQoS = string(body[4:len(body)-1]), int(body[len(body)-1])
		return "subscribe", mqtt.Packet(mqtt.SubAck, body[:2], []byte{1})
	case mqtt.Disconnect:
		c.Left = true
	case mqtt.Publish:
		topic, id, payload, err := mqtt.Message(first, body)
		if err != nil {
			return "", nil
		}
		q := Question{ID: c.CommonName, Topic: topic, QoS: first >> 1 & 3, Retain: first&1 != 0}
		json.Unmarshal(payload, &q.Message)
		c.Questions = append(c.Questions, q)
		reply = mqtt.Packet(mqtt.PubAck, id)
		if step.Answers != nil {
			for _, a := range step.Answers(q) {
				reply = append(reply, mqtt.Packet(mqtt.Publish|2, mqtt.Text(a.Topic), mqtt.Number(7), a.Payload)...)
			}
		}
		return "publish", reply
	}
	return "", nil
}

// ---- certificates

type authority struct {
	certificate *x509.Certificate
	key         *ecdsa.PrivateKey
}

func newAuthority() (*authority, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	c := template("test root " + rand.Text())
	c.IsCA, c.BasicConstraintsValid = true, true
	der, err := x509.CreateCertificate(rand.Reader, c, c, key.Public(), key)
	if err != nil {
		return nil, err
	}
	certificate, err := x509.ParseCertificate(der)
	return &authority{certificate, key}, err
}

func (a *authority) pem() string { return text("CERTIFICATE", a.certificate.Raw) }

func (a *authority) issue(name, host string) (tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	c := template(name)
	if host != "" {
		c.DNSNames = []string{host}
	}
	der, err := x509.CreateCertificate(rand.Reader, c, a.certificate, key.Public(), a.key)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, err
}

func template(name string) *x509.Certificate {
	return &x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: name}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour)}
}

func text(label string, der []byte) string {
	return string(pem.EncodeToMemory(&pem.Block{Type: label, Bytes: der}))
}
