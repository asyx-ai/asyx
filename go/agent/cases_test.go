package agent

import (
	"cmp"
	"context"
	"crypto"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"asyx.ai/agent/internal/broker"
)

// The shared cases (testdata/cases), which @asyx/agent passes too, with the calls of this package.

type shared struct {
	Name     string
	Time     time.Time
	Identity string
	Change   json.RawMessage
	Keys     []string
	Steps    []step
	// Helper and Setting: what the key helper does and the environment, in the cases of keys in the chip
	Helper  *helperDoes
	Setting map[string]string
	// Removed: the files of each id in the removed place
	Removed map[string]map[string]*content
	step
}

type step struct {
	Moment                string
	Change, SecondReading json.RawMessage
	After                 int
	Call                  map[string]arguments
	WaitMs                int
	TimeoutMs             int
	CallsAtOnce           int
	Connections           []struct {
		At, Does string
		InPieces bool
		Answers  []struct {
			To, Topic, Type string
			Text            *string
			Data            map[string]any
		}
	}
	Address address
	App     *appDoes
	Expect  expected
	Reads   int
}

type arguments struct {
	ID, Command, RequestValue, Code, Ticket, Token, AppID, Account string
	Message                                                        map[string]any
	Usage                                                          *Usage
	Address                                                        *string
	URL, Method, Body                                              string
	Headers                                                        map[string]string
}

// appDoes is what the app at an address answers: its card, and the request itself.
type appDoes struct{ Card, Answer *appAnswer }
type appAnswer struct {
	Status         int
	JSON           json.RawMessage
	Text, Location string
	PaddedTo       int
	Closes         bool
}
type appAsked struct{ Method, Address, Path, Authorization, Body, Type string }

// app is the app of a case: it plays every address, and keeps what it was asked.
type app struct {
	mu    sync.Mutex
	does  *appDoes
	asked []appAsked
}

func (a *app) RoundTrip(r *http.Request) (*http.Response, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	q := appAsked{Method: r.Method, Address: r.URL.Scheme + "://" + r.URL.Host, Path: r.URL.RequestURI(), Authorization: r.Header.Get("Authorization"), Type: r.Header.Get("Content-Type")}
	if r.Body != nil {
		body, _ := io.ReadAll(r.Body)
		q.Body = string(body)
	}
	if r.Host != r.URL.Host {
		return nil, errors.New("another host")
	}
	a.asked = append(a.asked, q)
	if a.does == nil {
		return nil, errors.New("nobody asked for an app")
	}
	is := a.does.Answer
	if r.URL.Path == cardPath {
		is = a.does.Card
	}
	if is == nil || is.Closes {
		return nil, errors.New("closed")
	}
	text := is.Text + string(is.JSON)
	if n := is.PaddedTo + 1 - len(text); is.PaddedTo > 0 && n > 0 {
		text += strings.Repeat(" ", n)
	}
	header := http.Header{}
	if is.Location != "" {
		header.Set("Location", is.Location)
	}
	return &http.Response{StatusCode: is.Status, Header: header, Body: io.NopCloser(strings.NewReader(text)), Request: r}, nil
}

type expected struct {
	Result  map[string]any
	Refusal *struct{ Code, Reason, Words, Kind, PlanKind string }
	Missing string
	// Certificate says which one the server got, in the cases of a renewal: own or another
	Certificate string
	// Through says how the server was reached, in app-key-place.json: file or helper
	Through  string
	MostOpen int
	Asked    []appAsked // what the app of a visit was asked
	Sent     []struct {
		Topic   string
		Message map[string]any
	}
}

type address struct {
	Status            int
	Keys              []string
	Text              *string
	Location          string
	PaddedTo          int
	BreaksOff, Closes bool
}

// contract is the folder of the cases: testdata/cases in a numbered copy, which holds them, and else the one that Asyx keeps.
var contract = func() string {
	if _, err := os.Stat("testdata/cases"); err == nil {
		return "testdata/cases/"
	}
	return "../agent-contract/cases/"
}()

// saysHere gives a case's words as this system says them: the cases have a Mac's, and Windows names this computer and its chip.
func saysHere(words string) string {
	if runtime.GOOS != "windows" {
		return words
	}
	return strings.NewReplacer("The Mac's chip", "This computer's chip", "this Mac", "this computer").Replace(words)
}

func readCases(t *testing.T, file string, into any) {
	t.Helper()
	content, err := os.ReadFile(contract + file)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(content, into); err != nil {
		t.Fatal(file, err)
	}
}

func casesOf(t *testing.T, file string) []shared {
	var all struct{ Cases []shared }
	readCases(t, file, &all)
	return all.Cases
}

type wholeIdentity struct {
	ID, Folder string
	Files      map[string]*content
}
type content struct {
	Text                   *string
	JSON                   json.RawMessage
	Key, Certificate, Root string
	Public                 string // the public half of a key
}

// publicOf gives the public half of a key as asyx keeps it beside a key in the chip.
func publicOf(t *testing.T, key string) string {
	t.Helper()
	block, _ := pem.Decode([]byte(key))
	private, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(private.(crypto.Signer).Public())
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der}))
}

// home writes an identity's files as the case describes them.
func home(t *testing.T, b *broker.Broker, who wholeIdentity, change json.RawMessage) string {
	dir := t.TempDir()
	if string(change) == `"no folder"` {
		return dir
	}
	files := maps.Clone(who.Files)
	if change != nil {
		var changed map[string]*content
		if err := json.Unmarshal(change, &changed); err != nil {
			t.Fatal(err)
		}
		maps.Copy(files, changed)
	}
	write(t, b, filepath.Join(dir, ".asyx", who.Folder), who.ID, files)
	return dir
}

// write makes a folder with an identity's files in it.
func write(t *testing.T, b *broker.Broker, folder, id string, files map[string]*content) {
	t.Helper()
	own, key, err := b.Identity(id)
	if err != nil {
		t.Fatal(err)
	}
	_, another, err := b.Identity(id)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, is := range files {
		if is == nil {
			continue
		}
		text := string(is.JSON)
		switch {
		case is.Text != nil:
			text = *is.Text
		case is.Key == "own":
			text = key
		case is.Key == "another":
			text = another
		case is.Public == "own":
			text = publicOf(t, key)
		case is.Public == "another":
			text = publicOf(t, another)
		case is.Certificate == "own":
			text = own
		case is.Root != "":
			text = b.Root
		}
		if err := os.WriteFile(filepath.Join(folder, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

// removedPlace is where the folder of a removed agent is.
func removedPlace(home, id string) string { return filepath.Join(home, ".asyx", "old", "agents", id) }

// everyFile gives what is under a folder: names, modes, times of change and contents.
func everyFile(t *testing.T, dir string) map[string]string {
	t.Helper()
	all := map[string]string{}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(path) // not d.Info(): a folder read on Windows gives its folders' times late
		if err != nil {
			return err
		}
		text := info.Mode().String() + info.ModTime().String()
		if !d.IsDir() {
			content, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			text += string(content)
		}
		all[path] = text
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return all
}

// make makes the call that a case names and gives the result in the words of the cases.
func (s step) make(ctx context.Context, c *Client) (map[string]any, error) {
	stamp := func(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }
	for name, a := range s.Call {
		switch name {
		case "ask_as_onty":
			return c.AskAsApp(ctx, a.ID, a.Command, a.Message)
		case "start_sign_in":
			r, err := c.StartSignIn(ctx, a.ID, a.RequestValue)
			given := map[string]any{"appId": r.AppID, "expiresAt": stamp(r.ExpiresAt), "signInAddress": r.SignInAddress}
			if r.Account != "" {
				given["account"] = r.Account
			}
			return given, err
		case "exchange_sign_in_code":
			r, err := c.ExchangeSignInCode(ctx, a.ID, a.Code)
			return map[string]any{"appId": r.AppID, "ticket": r.Ticket, "expiresAt": stamp(r.ExpiresAt)}, err
		case "agent_token":
			var options []TokenOption
			if a.Usage != nil {
				options = append(options, WithUsage(*a.Usage))
			}
			r, err := c.AgentToken(ctx, a.ID, options...)
			given := map[string]any{"agentId": r.AgentID, "appId": r.AppID, "token": r.Token, "expiresAt": stamp(r.ExpiresAt), "renewAt": stamp(r.RenewAt)}
			if r.Name != "" { // both or neither
				given["name"], given["slug"] = r.Name, nil
				if r.Slug != "" {
					given["slug"] = r.Slug
				}
			}
			if r.Usage != "" {
				given["usage"] = r.Usage
			}
			return given, err
		case "check_ticket":
			r, err := c.CheckSignInTicket(ctx, a.Ticket, SignIn{AppID: a.AppID, Account: a.Account, RequestValue: a.RequestValue})
			return map[string]any{"id": r.ID, "email": r.Email, "account": r.Account, "how": r.How, "signedInAt": stamp(r.SignedInAt)}, err
		case "check_agent_token":
			var options []CheckOption
			if a.Address != nil {
				options = append(options, AtAddress(*a.Address))
			}
			r, err := c.CheckAgentToken(ctx, a.Token, a.AppID, options...)
			given := map[string]any{"agentId": r.ID, "appId": r.AppID, "account": r.Account, "computerId": r.ComputerID}
			for name, is := range map[string]string{"name": r.Name, "home": r.Home, "slug": r.Slug} {
				if is != "" {
					given[name] = is
				}
			}
			if r.SameAccount {
				given["sameAccount"] = true
			}
			return given, err
		case "address":
			if at := placeOf(*a.Address); at != (place{}) {
				return map[string]any{"address": at.String()}, nil
			}
			return nil, errors.New("agent: the case needs the app's address")
		case "visit":
			request, err := http.NewRequest("GET", a.URL, strings.NewReader(a.Body))
			if err != nil {
				return nil, errors.New("agent: VisitApp needs url: Go reads none")
			}
			request.Method = cmp.Or(a.Method, "GET")
			for name, is := range a.Headers {
				request.Header.Set(name, is)
			}
			r, err := c.VisitApp(ctx, a.ID, request)
			if err != nil {
				return nil, err
			}
			defer r.Body.Close()
			body, err := io.ReadAll(r.Body)
			return map[string]any{"status": float64(r.StatusCode), "body": string(body)}, err
		}
	}
	return nil, errors.New("the case names no call")
}

var missing = regexp.MustCompile(`^agent: (?:CheckSignInTicket needs (\w+)$|AgentToken needs (usage\.\w+) |VisitApp needs (url|headers|method)\b|.* needs the app's (address|id)\b)`)

// calls makes a step's calls at the same moment and compares each with what is expected.
func (s step) calls(t *testing.T, c *Client) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(cmp.Or(s.TimeoutMs, 10_000))*time.Millisecond)
	defer cancel()
	var all sync.WaitGroup
	for range max(1, s.CallsAtOnce) {
		all.Go(func() {
			result, err := s.make(ctx, c)
			refusal, refused := errors.AsType[*Error](err)
			want := s.Expect
			switch {
			case want.Refusal != nil:
				if !refused || string(refusal.Code) != want.Refusal.Code || refusal.Reason != want.Refusal.Reason || refusal.Message != saysHere(want.Refusal.Words) || string(refusal.Kind) != want.Refusal.Kind || refusal.PlanKind != want.Refusal.PlanKind {
					t.Errorf("got %v, %#v\nwant the refusal %+v", result, err, *want.Refusal)
				}
			case want.Missing != "":
				if m := missing.FindStringSubmatch(errorText(err)); refused || m == nil || !strings.EqualFold(m[1]+m[2]+m[3]+strings.Replace(m[4], "id", "appId", 1), want.Missing) {
					t.Errorf("got %v, %#v\nwant a wrong call without %s", result, err, want.Missing)
				}
			case err != nil || !reflect.DeepEqual(result, want.Result):
				t.Errorf("got %v, %#v\nwant %v", result, err, want.Result)
			}
		})
	}
	all.Wait()
}

func errorText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// connected runs a step over the connections it names and no others, and looks at what every connection has in common.
func (s step) connected(t *testing.T, b *broker.Broker, c *Client, id string) {
	t.Helper()
	var mu sync.Mutex
	opened := 0
	b.Next = func() broker.Step {
		mu.Lock()
		defer mu.Unlock()
		opened++
		if opened > len(s.Connections) {
			return broker.Step{At: "reach"}
		}
		does := s.Connections[opened-1]
		return broker.Step{At: does.At, Does: does.Does, InPieces: does.InPieces, Answers: func(q broker.Question) (answers []broker.Answer) {
			for _, a := range does.Answers {
				instance := q.Message["instanceId"]
				if a.To != "this request" {
					instance = "another"
				}
				payload, _ := json.Marshal(map[string]any{"type": cmp.Or(a.Type, "identity_ack"), "v": 1, "instanceId": instance, "data": a.Data})
				if a.Text != nil {
					payload = []byte(*a.Text)
				}
				answers = append(answers, broker.Answer{Topic: own(q.ID) + cmp.Or(a.Topic, "evt/ack"), Payload: payload})
			}
			return answers
		}}
	}
	before := everyFile(t, c.Home)
	s.calls(t, c)
	for i := 0; i < 200 && b.Open() > 0; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	seen, most, open := b.Seen()
	if opened != len(s.Connections) || open != 0 {
		t.Errorf("%d connections, %d still open; want %d and none", opened, open, len(s.Connections))
	}
	if s.Expect.MostOpen != 0 && most != s.Expect.MostOpen {
		t.Errorf("%d connections at once, want %d", most, s.Expect.MostOpen)
	}
	if !reflect.DeepEqual(everyFile(t, c.Home), before) {
		t.Error("a file changed")
	}
	instances := map[any]bool{}
	var sent []broker.Question
	for i, k := range seen {
		if k.CommonName != id || k.Protocol != "x-amzn-mqtt-ca" || k.ClientID != id || k.Level != 4 || k.Flags != 2 || k.Keepalive != 1200 {
			t.Errorf("the connection is another: %+v", k)
		}
		if k.Subscribed != "" && (k.Subscribed != own(id)+"evt/#" || k.SubscribedQoS != 1) {
			t.Errorf("the subscription is another: %+v", k)
		}
		for _, q := range k.Questions {
			if text, _ := q.Message["requestId"].(string); text == "" || instances[q.Message["instanceId"]] || q.QoS != 1 || q.Retain {
				t.Errorf("the question is another: %+v", q)
			}
			instances[q.Message["instanceId"]] = true
			sent = append(sent, q)
		}
		if s.Expect.Result != nil && i == len(seen)-1 && !k.Left {
			t.Error("it does not say that it leaves")
		}
	}
	for i, want := range s.Expect.Sent {
		if len(sent) != len(s.Expect.Sent) {
			t.Fatalf("%d questions, want %d", len(sent), len(s.Expect.Sent))
		}
		delete(sent[i].Message, "requestId")
		delete(sent[i].Message, "instanceId")
		if sent[i].Topic != want.Topic || !reflect.DeepEqual(sent[i].Message, want.Message) {
			t.Errorf("sent %v\nwant %v", sent[i], want)
		}
	}
}

// renewal goes through the moments of a renewal: the files change between the steps, and once between the first and the second reading.
// log is what the key helper was asked, in the cases where the key goes to the other place; else empty.
func renewal(t *testing.T, b *broker.Broker, who wholeIdentity, k shared, log string) {
	kept := betweenReads
	defer func() { betweenReads = kept }()
	dir := home(t, b, who, nil)
	folder := filepath.Join(dir, ".asyx", who.Folder)
	texts := map[string]string{}
	for _, name := range []string{"private.pem.key", "device.pem.crt"} {
		text, err := os.ReadFile(filepath.Join(folder, name))
		if err != nil {
			t.Fatal(err)
		}
		texts["own "+name] = string(text)
	}
	certificate, key, err := b.Identity(who.ID)
	if err != nil {
		t.Fatal(err)
	}
	texts["another private.pem.key"], texts["another device.pem.crt"] = key, certificate
	put := func(change json.RawMessage) {
		var files map[string]*content
		if err := json.Unmarshal(change, &files); err != nil {
			t.Fatal(err)
		}
		for name, is := range files {
			at := filepath.Join(folder, name)
			if is == nil {
				os.Remove(at)
				continue
			}
			text := string(is.JSON)
			if is.Key != "" {
				text = texts[is.Key+" private.pem.key"]
			} else if is.Public != "" {
				text = publicOf(t, texts[is.Public+" private.pem.key"])
			} else if is.Certificate != "" {
				text = texts[is.Certificate+" device.pem.crt"]
			}
			if err := os.WriteFile(at, []byte(text), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	c := &Client{Home: dir, Dial: b.Dial, WaitForAgents: -1}
	for _, s := range k.Steps {
		t.Run(s.Moment, func(t *testing.T) {
			put(s.Change)
			c.now = goesOn(k.Time.Add(time.Duration(s.After) * time.Second))
			s.Call = k.Call
			var before map[string]string
			read := 0
			betweenReads = func(context.Context) {
				read++
				if s.SecondReading != nil {
					put(s.SecondReading)
				}
				before = everyFile(t, dir)
			}
			answers := s.Connections[0].Answers
			opened := 0
			b.Next = func() broker.Step {
				opened++
				return broker.Step{Answers: func(q broker.Question) []broker.Answer {
					payload, _ := json.Marshal(map[string]any{"type": "identity_ack", "v": 1, "instanceId": q.Message["instanceId"], "data": answers[0].Data})
					return []broker.Answer{{Topic: own(q.ID) + "evt/ack", Payload: payload}}
				}}
			}
			before = everyFile(t, dir)
			earlier := connects(t, log)
			s.calls(t, c)
			if want := s.Expect.Through == "helper"; log != "" && want != (connects(t, log) == earlier+1) {
				t.Errorf("the helper connected %d times; want %s", connects(t, log)-earlier, s.Expect.Through)
			}
			seen, _, _ := b.Seen()
			if len(seen) != 1 || opened != 1 {
				t.Fatalf("%d connections, want one", opened)
			}
			block, _ := pem.Decode([]byte(texts[s.Expect.Certificate+" device.pem.crt"]))
			if seen[0].Certificate != string(block.Bytes) {
				t.Errorf("the server got the other certificate than %q", s.Expect.Certificate)
			}
			if want := s.SecondReading != nil; want != (read == 1) || read > 1 {
				t.Errorf("read a second time %d times, want %v", read, want)
			}
			if !reflect.DeepEqual(everyFile(t, dir), before) {
				t.Error("the module changed a file")
			}
		})
	}
}

// goesOn is a clock that starts at a time and goes on.
func goesOn(at time.Time) func() time.Time {
	from := time.Now()
	return func() time.Time { return at.Add(time.Since(from)) }
}

func standsStill(at time.Time) func() time.Time { return func() time.Time { return at } }

// Nothing else of the contract is left out: a file of cases that no test here reads is an error.
func TestSharedCases(t *testing.T) {
	b, err := broker.New()
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	var whole struct{ Whole map[string]wholeIdentity }
	readCases(t, "identity.json", &whole)
	var published struct{ Keys map[string]json.RawMessage }
	readCases(t, "keys.json", &published)

	overConnections := func(t *testing.T, k shared) {
		who := whole.Whole[k.Identity]
		c := &Client{Home: home(t, b, who, k.Change), Dial: b.Dial}
		for id, files := range k.Removed {
			write(t, b, removedPlace(c.Home, id), id, files)
		}
		steps := k.Steps
		if steps == nil {
			steps = []step{k.step}
		}
		for _, s := range steps {
			if s.Call == nil {
				s.Call = k.Call
			}
			c.now = goesOn(k.Time.Add(time.Duration(s.After) * time.Second))
			c.WaitForAgents = cmp.Or(time.Duration(s.WaitMs)*time.Millisecond, -1)
			s.connected(t, b, c, who.ID)
		}
	}
	visits := func(t *testing.T, k shared) {
		who, at := whole.Whole[k.Identity], &app{}
		c := &Client{Home: home(t, b, who, nil), Dial: b.Dial, Apps: at, WaitForAgents: -1}
		for i, s := range k.Steps {
			if s.Call == nil {
				s.Call = k.Call
			}
			c.now = goesOn(k.Time.Add(time.Duration(s.After) * time.Second))
			at.does, at.asked = s.App, nil
			s.connected(t, b, c, who.ID)
			if !slices.Equal(at.asked, s.Expect.Asked) {
				t.Errorf("step %d: the app was asked %+v\nwant %+v", i+1, at.asked, s.Expect.Asked)
			}
		}
	}
	checked := func(t *testing.T, k shared) {
		c := &Client{now: standsStill(k.Time), Keys: &server{address: address{Status: 200, Keys: k.Keys}, published: published.Keys}}
		k.step.calls(t, c)
	}
	plays := map[string]func(*testing.T, shared){
		"identity.json": overConnections, "questions.json": overConnections, "held-token.json": overConnections, "removed.json": overConnections,
		"renewal.json":       func(t *testing.T, k shared) { renewal(t, b, whole.Whole[k.Identity], k, "") },
		"person-ticket.json": checked, "agent-token.json": checked, "visit-token.json": checked, "addresses.json": checked, "visit.json": visits,
		"keys-in-chip.json":  func(t *testing.T, k shared) { keysInChip(t, b, whole.Whole[k.Identity], k) },
		"app-key-place.json": func(t *testing.T, k shared) { appKeyPlace(t, b, whole.Whole[k.Identity], k) },
		"published-keys.json": func(t *testing.T, k shared) {
			at := &server{published: published.Keys}
			c := &Client{Keys: at}
			for i, s := range k.Steps {
				c.now = standsStill(k.Time.Add(time.Duration(s.After) * time.Second))
				at.address = s.Address
				s.calls(t, c)
				if at.reads != s.Reads {
					t.Errorf("step %d: the keys were read %d times, want %d", i+1, at.reads, s.Reads)
				}
			}
		},
	}
	files, err := filepath.Glob(contract + "*.json")
	if err != nil || len(files) != len(plays)+1 {
		t.Fatal("the files of cases are others", files, err)
	}
	all, passed := 0, 0
	for _, file := range files {
		file = filepath.Base(file)
		if file == "keys.json" {
			continue
		}
		list := casesOf(t, file)
		good := 0
		for _, k := range list {
			if t.Run(file+": "+k.Name, func(t *testing.T) { plays[file](t, k) }) {
				good++
			}
		}
		t.Logf("%s: %d of %d cases pass", file, good, len(list))
		all, passed = all+len(list), passed+good
	}
	t.Logf("shared cases: %d of %d pass", passed, all)
}

// server answers the address of the public keys as a case says.
type server struct {
	address   address
	published map[string]json.RawMessage
	mu        sync.Mutex
	reads     int
}

func (s *server) RoundTrip(r *http.Request) (*http.Response, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	keys := []json.RawMessage{}
	if r.URL.String() != keysAddress { // a redirect that was followed
		keys = append(keys, s.published["key-1"])
		body, _ := json.Marshal(map[string]any{"keys": keys})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(body))), Header: http.Header{}, Request: r}, nil
	}
	s.reads++
	a := s.address
	if a.Closes {
		return nil, errors.New("closed")
	}
	for _, n := range a.Keys {
		keys = append(keys, s.published[n])
	}
	body, _ := json.Marshal(map[string]any{"keys": keys, "x": strings.Repeat("x", a.PaddedTo)})
	if a.Text != nil {
		body = []byte(*a.Text)
	}
	var text io.Reader = strings.NewReader(string(body))
	if a.BreaksOff {
		text = io.MultiReader(io.LimitReader(text, 40), broken{})
	}
	header := http.Header{}
	if a.Location != "" {
		header.Set("Location", a.Location)
	}
	return &http.Response{StatusCode: a.Status, Body: io.NopCloser(text), Header: header, Request: r}, nil
}

type broken struct{}

func (broken) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }
