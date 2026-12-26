# Asyx for an Onty, in Go

`asyx.ai/agent` is Onty's half of `@asyx/agent` in Go: it asks Asyx a question as an Onty, gets an agent's token, signs a person in,
and checks a person's ticket and an agent's token.

**This module is published only on the owner's word.** Until that word it stays private to Asyx: not in a public repository, not in
a package, not on a website, and people who use a program that is made with it get the program, never this source. It goes public only
in the public repository's go/ folder, with the key helper, file by file as the release tool's publish set names them. It holds no
licence text here: the owner gives it.

It runs on **macOS on Apple silicon only**. It uses nothing but Go's own library, and no C code.

Checked with: go1.27.5

These are the Go versions that this release was checked with. Whoever builds with another one runs the tests first; they are part of
this folder. Go has no exported type for the alerts by which AWS refuses a certificate, so the module knows them by their text, and the
six tests named `TestAlert…` fail when a version of Go words one differently.

## Put it into a program

The folder is used as it is, as one folder of the program's own repository. A new version replaces the whole folder. The program's
`go.mod` names the folder with a `replace`, so Go never asks a server for `asyx.ai/agent`:

```sh
go mod edit -require=asyx.ai/agent@v0.1.0 -replace=asyx.ai/agent=./third_party/asyx-agent-go
```

`VERSION` has the number to write there. The program's own `go` line is 1.27 or later. Nothing is fetched.

| To do | Command |
| --- | --- |
| Check that the folder is as it was prepared | `sh third_party/asyx-agent-go/check.sh` |
| Run its tests from the program | `go test asyx.ai/agent/...` |
| Run its tests from its own folder, with the Go that is installed | `GOTOOLCHAIN=local go test ./...` |
| Build the program that people get | `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" .` |

Build the program that people get with exactly those options: without `-trimpath` it carries the paths of this source on the computer
that built it, and without `-s -w` the tables for a debugger.

A program that is given to people carries **Go's own licence notice**: the file `LICENSE` of the Go release it was built with, in the folder that `go env GOROOT` prints or the one above it. Its
text goes with the program, because Go's library is in it.

## Files and secrets

The module reads `~/.asyx`, where the `asyx` command and `@asyx/agent` keep the Ontys and agents of the computer. It **only reads**
there: it writes no file anywhere, prints nothing and logs nothing. Tokens and public keys are held in memory.

A process has one `agent.Client`. Its zero value is ready for use, by several goroutines at once. Ask as one Onty from one process at a
time: AWS keeps one connection for it, and a second one closes the first.

### A key in a Mac's chip

On a Mac, an agent's key, or the key of the app that accepts agents, may be in the Mac's Secure Enclave, as `asyx agent create` and
`asyx app create --accepts-agents` make them. The module holds no chip code: it starts
asyx's key helper as a child and talks to it over the child's input and output, with no socket file, in the numbered form of
[the contract](../agent-contract/README.md). With `ASYX_KEYS=file` it never starts the helper and reads every key from a file.

## Ask as an Onty

Any question that Asyx answers to an Onty. Here the Onty says where a browser comes back to after a sign-in.

```go
package onty

import (
	"context"

	"asyx.ai/agent"
)

var asyx agent.Client

func sendReturnAddress(ctx context.Context, ontyID string) error {
	_, err := asyx.AskAsApp(ctx, ontyID, "return_address", map[string]any{
		"returnAddress": "http://localhost:4000/signed-in",
	})
	return err
}
```

## Get an agent's token

Ask each time a token is needed: the one that is held is given again until it is time for a new one.

```go
package onty

import (
	"context"
	"net/http"
)

func asAgent(ctx context.Context, agentID string, request *http.Request) error {
	token, err := asyx.AgentToken(ctx, agentID)
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token.Token)
	return nil
}
```

`token.Name` is the agent's permanent name, as `asyx-agt-7F3A-CB0C82C08359`, and `token.Slug` the short name its owner gave it as it was when
Asyx gave the token, empty when there is none.

The sizes of the Onty's projects can go with the question, in whole MB and without a name or an id. They are sent only when Asyx is asked: with a
token that is held nothing goes out, and `Usage` of the answer is empty. Else it is `taken` or `refused`. A refused usage never refuses the
token: Asyx takes at most six in 24 hours for one Onty. A usage of another shape is an error that names the field, and nothing is sent.

```go
package onty

import (
	"context"

	"asyx.ai/agent"
)

func tokenWithSizes(ctx context.Context, agentID string, projects []int, database int) (token string, taken bool, err error) {
	given, err := asyx.AgentToken(ctx, agentID, agent.WithUsage(agent.Usage{Format: 1, Projects: projects, Database: database}))
	return given.Token, given.Usage == "taken", err
}
```

## Start a sign-in

The answer names the account that the Onty belongs to. Keep it with the request value: the ticket is checked against both. `state` is a
random value for this browser, of 22 to 128 letters, digits, `-` or `_`; it never goes to Asyx over the connection, and comes back with
the code. `rand.Text()` gives both values.

```go
package onty

import (
	"context"
	"crypto/rand"
)

type signIn struct{ account, requestValue, state string }

func startSignIn(ctx context.Context, ontyID string) (signIn, string, error) {
	s := signIn{requestValue: rand.Text(), state: rand.Text()}
	started, err := asyx.StartSignIn(ctx, ontyID, s.requestValue)
	if err != nil {
		return signIn{}, "", err
	}
	s.account = started.Account
	return s, started.SignInAddress + "&state=" + s.state, nil // send the browser there
}
```

## Exchange its code and check the person's ticket

The browser comes back with `code` and `state`. Compare `state` with the one that was kept before this. A code works once, for one
minute. Use a request value once: forget it with the first ticket that is accepted for it.

```go
package onty

import (
	"context"

	"asyx.ai/agent"
)

func finishSignIn(ctx context.Context, ontyID, code string, s signIn) (agent.Person, error) {
	given, err := asyx.ExchangeSignInCode(ctx, ontyID, code)
	if err != nil {
		return agent.Person{}, err
	}
	return asyx.CheckSignInTicket(ctx, given.Ticket, agent.SignIn{
		AppID:    ontyID,
		Account:      s.account,
		RequestValue: s.requestValue,
	})
}
```

## Check an agent's token

A token is good for one Onty. Give the id of the one that was asked.

```go
package onty

import "context"

func whoAsks(ctx context.Context, token, ontyID string) (agentID string, err error) {
	who, err := asyx.CheckAgentToken(ctx, token, ontyID)
	if err != nil {
		return "", err
	}
	return who.ID, nil
}
```

## Test with the stand-in

`asyx.ai/agent/agenttest` plays Asyx, so a test needs no account and no network. It has one Onty and one agent in a folder of its own,
and signs with a key of its own, so nothing of it passes as real.

```go
package onty

import (
	"context"
	"testing"

	"asyx.ai/agent/agenttest"
)

func TestSignIn(t *testing.T) {
	asyx, err := agenttest.New()
	if err != nil {
		t.Fatal(err)
	}
	defer asyx.Close()
	client, ctx := asyx.Client(), context.Background()

	started, err := client.StartSignIn(ctx, agenttest.AppID, "a-request-value-of-the-test")
	if err != nil {
		t.Fatal(err)
	}
	code, state, err := asyx.OpenSignInPage(started.SignInAddress + "&state=a-state-value-of-the-test")
	if err != nil || state != "a-state-value-of-the-test" {
		t.Fatal(state, err)
	}
	if _, err := client.ExchangeSignInCode(ctx, agenttest.AppID, code); err != nil {
		t.Fatal(err)
	}

	asyx.Refuse("agent_paused", "This agent is paused. Resume it in the Asyx console.")
	if _, err := client.AgentToken(ctx, agenttest.AgentID); err == nil {
		t.Error("a paused agent got a token")
	}
}
```

`StopCertificates(true)` makes it take no certificate, as AWS does after a pause or a removal, `RefuseUsage(true)` answers a usage
with `refused`, and `Questions()` counts what was asked.

## Refusals

A refusal is an `*agent.Error`: `Code` is one of the fixed codes below, `Message` is a sentence for a person. When Asyx itself refused,
`Reason` is its own fixed code, and the sentence is Asyx's.

```go
package onty

import (
	"errors"

	"asyx.ai/agent"
)

func isStopped(err error) bool {
	refusal, ok := errors.AsType[*agent.Error](err)
	return ok && (refusal.Code == agent.CodeAgentStopped || refusal.Code == agent.CodeAppStopped)
}
```

| `Code` | What it says |
| --- | --- |
| `app_not_here` | this Onty is not on this computer, or its files are not whole |
| `agent_not_here` | this agent is not on this computer, or its files are not whole |
| `key_missing` | the private key is missing or cannot be read |
| `app_stopped` | AWS does not take the Onty's certificate: it or its computer was removed, or agents are off |
| `agent_stopped` | AWS does not take the agent's certificate: it is paused, it, its Onty or its computer was removed, or agents are off |
| `unreachable` | no network, or no answer in time |
| `bad_answer` | Asyx's answer does not fit the question |
| `keys_unreachable` | Asyx's public keys cannot be read now, so nothing was checked |
| `ticket_refused` | the person's ticket is not good; the sentence says why, and `Kind` is the fixed reason |
| `token_refused` | the agent's token is not good; the sentence says why, and `Kind` is the fixed reason |
| `not_approved` | the computer is not approved, or the certificate is not the current one |
| `agents_off` | agents are off for this computer |
| `no_plan` | the account has no plan with agents |
| `version_too_old` | Asyx does not know this question |
| `key_try_again` | the Mac's chip does not answer now: try again |
| `key_run_setup` | this key does not work on this Mac: run `asyx setup` |
| `key_reinstall_asyx` | the asyx key helper is missing, does not start or is too old: install asyx again |
| `refused` | Asyx refused for another reason: read `Reason` |

A refused ticket or token also carries `Kind`. A program compares `Kind`; the sentence is for people. The kinds are `not_a_ticket`, `not_a_token`, `key_not_published`, `signature_wrong`, `issuer_wrong`, `not_for_a_person`, `not_for_an_agent`, `other_onty`, `other_account`, `other_sign_in`, `life_wrong`, `from_the_future`, `ended` and `person_incomplete`. Any other code has an empty `Kind`.

```go
package onty

import (
	"context"
	"errors"

	"asyx.ai/agent"
)

func ticketEnded(ctx context.Context, ticket string, expected agent.SignIn) bool {
	_, err := asyx.CheckSignInTicket(ctx, ticket, expected)
	refusal, ok := errors.AsType[*agent.Error](err)
	return ok && refusal.Kind == agent.KindEnded
}
```

After a change AWS needs a moment. So a connection that AWS refuses is tried again for 20 seconds before `app_stopped` or
`agent_stopped` comes; `WaitForAgents` sets another time, and `OnWait` is called when the waiting starts.

## Versions

A version below 1.0 may change what a program has written against it: a name, a field or a refusal can be another one in the next
number. Read this page again with each new version, build the program and run its tests. A number is used
once: what was prepared as `v0.1.0` stays what it is, and a correction is a new number.
