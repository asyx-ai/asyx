package agent

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

// kind is what an Onty and an agent have of their own.
type kind struct {
	folder, file                    string
	id                              *regexp.Regexp
	notHere, noKey, broken, stopped *Error
	tooOld                          *Error // nil for an agent, whose folder says no form of its key
	own                             *kind  // what is said instead of an app whose app.json says own: one that its maker made without Onty
}

// highestForm is the highest form of an app's key, keyForm in its app.json, that this module can use: 1 is a file, 2 the Mac's chip.
const highestForm = 2

// The word for an app comes from its kind, which its app.json says, and is chosen in read alone. Where no app is found the
// sentence says "this app", which is true of both kinds.
var ownApp = kind{
	noKey:   &Error{Code: CodeKeyMissing, Message: "This app's key is missing on this computer, so its identity cannot be used here. asyx app rekey with its id gives it a new key and certificate."},
	broken:  &Error{Code: CodeAppNotHere, Message: "Files of this app's identity are missing or broken on this computer. Run asyx app create again with the same ref: it gives the same identity and puts them back."},
	stopped: &Error{Code: CodeAppStopped, Message: "Asyx does not accept this app's certificate now. Agents are off for this computer, or the computer or this app was removed. asyx status says how the computer stands, and asyx app list shows its apps."},
	tooOld:  formTooNew,
}

var formTooNew = &Error{Code: CodeModuleTooOld, Message: "The app's key is kept in a newer form than this program can read: upgrade the program."}

var onty = kind{
	own:    &ownApp,
	folder: "apps", file: "app.json", id: regexp.MustCompile(`^app_[0-9A-F]{12}$`),
	notHere: &Error{Code: CodeAppNotHere, Message: "This app is not on this computer. asyx app list shows the ones that are."},
	noKey:   &Error{Code: CodeKeyMissing, Message: "Onty's key is missing on this computer, so its identity cannot be used here. Remove this Onty in the Asyx console and create it again. Removing it also removes its agents."},
	broken:  &Error{Code: CodeAppNotHere, Message: "Files of this Onty's identity are missing or broken on this computer. Run asyx app create again with the same ref: it gives the same identity and puts them back."},
	stopped: &Error{Code: CodeAppStopped, Message: "Asyx does not accept Onty's certificate now. Agents are off for this computer, or the computer or this Onty was removed. asyx status says how the computer stands, and asyx app list shows its apps."},
	tooOld:  formTooNew,
}

var anAgent = kind{
	folder: "agents", file: "agent.json", id: regexp.MustCompile(`^agent_[0-9A-F]{12}$`),
	notHere: &Error{Code: CodeAgentNotHere, Message: "This agent is not on this computer."},
	noKey:   &Error{Code: CodeKeyMissing, Message: "This agent's key is missing on this computer, so its identity cannot be used here. Remove this agent in the Asyx console and create a new one."},
	broken:  &Error{Code: CodeAgentNotHere, Message: "Files of this agent's identity are missing or broken on this computer. Remove this agent in the Asyx console and create a new one."},
	stopped: &Error{Code: CodeAgentStopped, Message: "Asyx does not accept this agent's certificate now. The agent is paused or was removed, its app was removed, Agents are off for this computer, or the computer was removed. Open the page Agents in the Asyx console to see which."},
}

// removedSays has Asyx's codes for an agent that was removed, alone or with its app, and Asyx's words for each.
var removedSays = map[string]string{
	"agent_removed": "This agent was removed. Removing an agent is for good.",
	"app_removed":   "The app this agent belongs to was removed, and the agent with it. asyx app list shows the apps of this computer.",
}

// removed gives the refusal of an agent that is in the removed place, where asyx and @asyx/agent move the folder of an agent that Asyx
// removed; nil when it is not there. Of what is there only the code is read, and nothing is ever moved, written or used to sign.
func (c *Client) removed(agentID string) *Error {
	if !anAgent.id.MatchString(agentID) {
		return nil
	}
	dir := filepath.Join(c.home(), ".asyx", "old", "agents", agentID)
	// The folder first and then the code: it comes whole, in one rename. Reading a folder fails only after it was opened. One that may not
	// be opened is there too when its code can be read.
	_, err := os.ReadFile(dir)
	failed, ok := errors.AsType[*fs.PathError](err)
	text, unread := os.ReadFile(filepath.Join(dir, "removed.json"))
	if ok && failed.Op == "open" && unread != nil {
		return nil
	}
	code, _ := object(text)["code"].(string)
	if removedSays[code] == "" {
		code = "agent_removed"
	}
	return &Error{Code: CodeRefused, Reason: code, Message: removedSays[code]}
}

// identity is what an Onty or an agent connects with.
type identity struct {
	id, dir, endpoint string
	key               *ownKey
	chain             [][]byte
	leaf              *x509.Certificate
	roots             *x509.CertPool
	stopped           *Error // what is said when AWS refuses its certificate
}

// betweenReads is the moment a key and a certificate that do not fit are given before they are read again.
var betweenReads = func(ctx context.Context) { sleep(ctx, 100*time.Millisecond) }

// identity reads an identity's files. A key and a certificate that do not belong together may be in the middle of being replaced, so
// they are read once more. It takes no lock and writes nothing.
func (c *Client) identity(ctx context.Context, k *kind, id string) (*identity, error) {
	if !k.id.MatchString(id) {
		return nil, k.notHere
	}
	own, fits, refusal := k.read(filepath.Join(c.home(), ".asyx", k.folder, id), id)
	if refusal == nil && !fits {
		betweenReads(ctx)
		own, fits, refusal = k.read(own.dir, id)
	}
	if refusal != nil {
		return nil, refusal
	}
	if !fits {
		return nil, unreachable // as @asyx/agent says it
	}
	return own, nil
}

func (k *kind) read(dir, id string) (own *identity, fits bool, refusal *Error) {
	file := func(name string) []byte {
		content, _ := os.ReadFile(filepath.Join(dir, name)) // one that cannot be read is as one that is not there
		return content
	}
	about := object(file(k.file))
	if about["status"] != "active" {
		return nil, false, k.notHere
	}
	if about["own"] == true && k.own != nil {
		k = k.own
	}
	// before the key is looked for; which key is used, the files say
	if form, _ := about["keyForm"].(float64); k.tooOld != nil && form > highestForm {
		return nil, false, k.tooOld
	}
	key := readKey(dir, id)
	if key == nil {
		return nil, false, k.noKey
	}
	endpoint, _ := object(file("manifest.json"))["endpoint"].(string)
	chain := certificates(file("device.pem.crt"))
	root := file("AmazonRootCA1.pem")
	if endpoint == "" || len(chain) == 0 || len(root) == 0 {
		return nil, false, k.broken
	}
	leaf, err := x509.ParseCertificate(chain[0])
	if err != nil {
		return nil, false, k.broken
	}
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM(root) // without one in it no server is accepted
	own = &identity{id: id, dir: dir, endpoint: endpoint, key: key, chain: chain, leaf: leaf, roots: roots, stopped: k.stopped}
	return own, key.fits(leaf), nil
}

// object reads a JSON object; nil when it is none. A map and not a struct: encoding/json takes AUD for a field named aud.
func object(text []byte) map[string]any {
	var o map[string]any
	if json.Unmarshal(text, &o) != nil {
		return nil
	}
	return o
}

func certificates(text []byte) (chain [][]byte) {
	for block, rest := pem.Decode(text); block != nil; block, rest = pem.Decode(rest) {
		if block.Type == "CERTIFICATE" {
			chain = append(chain, block.Bytes)
		}
	}
	return chain
}
