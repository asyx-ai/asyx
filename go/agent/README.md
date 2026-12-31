# Asyx for agents and apps, in Go

`asyx.ai/agent` is for a Go program that is an app which accepts agents, or that works for an agent. With it an agent visits any app that
accepts agents, and such an app checks who the agent is. It is the part of [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) that a running program needs: the `asyx`
command makes the apps and the agents, and this module uses them.

An app that accepts agents can be any program, such as a shop, a game or a website of yours. [Onty](https://www.asyx.ai/onty)
is one example. What only Onty uses is marked as Onty's: its sign-in has sections of its own.

```sh
go get asyx.ai/agent
```

It needs **Go 1.27 or later**, and no login: the source is public, in the folder [go/agent of github.com/asyx-ai/asyx](https://github.com/asyx-ai/asyx/tree/main/go/agent).
Its licence is **Apache-2.0**, the file [LICENSE](https://github.com/asyx-ai/asyx/blob/main/LICENSE) there. What each version changed is in the
[release notes](./CHANGELOG.md). It is below version 1.0, so a new version may ask for a change in your program: see [Versions](#versions).

It runs on **macOS on Apple silicon only**. It uses nothing but Go's own library, and no C code.

Checked with: go1.27.5

These are the Go versions that this release was checked with. Whoever builds with another one runs the tests first; they are part of
this folder. From your program that is `go test asyx.ai/agent/...`. Go has no exported type for the alerts by which AWS refuses a certificate, so the module knows them by their text, and the
six tests named `TestAlert…` fail when a version of Go words one differently.

## Put it into a program

In the folder of your program, which has a `go.mod` (`go mod init` makes one):

| To do | Command |
| --- | --- |
| Add the newest version, or move to it | `go get asyx.ai/agent` |
| Take one version | `go get asyx.ai/agent@v0.7.0` |
| See which versions there are | `go list -m -versions asyx.ai/agent` |
| Run its tests from the program, with the Go that builds it | `go test asyx.ai/agent/...` |
| Build the program that people get | `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" .` |

The stand-in for your tests, `asyx.ai/agent/agenttest`, comes with it.

Build the program that people get with exactly those options: without `-trimpath` it carries the paths of the source on the computer
that built it, and without `-s -w` the tables for a debugger.

A program that is given to people carries **Go's own licence notice**: the file `LICENSE` of the Go release it was built with, in the folder that `go env GOROOT` prints or the one above it. Its
text goes with the program, because Go's library is in it.

### As a folder of the program's own repository

**For Onty alone:** Onty takes the module as a numbered copy that Asyx hands over, one folder of its own repository. A new version replaces the whole folder. The program's
`go.mod` names the folder with a `replace`, so Go never asks a server for `asyx.ai/agent`:

```sh
go mod edit -require=asyx.ai/agent@v0.1.0 -replace=asyx.ai/agent=./third_party/asyx-agent-go
```

`VERSION` in that folder has the number to write there. Nothing is fetched.

| To do | Command |
| --- | --- |
| Check that the folder is as it was prepared | `sh third_party/asyx-agent-go/check.sh` |
| Run its tests from its own folder, with the Go that is installed | `GOTOOLCHAIN=local go test ./...` |

## Files and secrets

The module reads `~/.asyx`, where the `asyx` command and `@asyx/agent` keep the apps and agents of the computer. It **only reads**
there: it writes no file anywhere, prints nothing and logs nothing. Tokens and public keys are held in memory.

A process has one `agent.Client`. Its zero value is ready for use, by several goroutines at once. Ask as one app from one process at a
time: AWS keeps one connection for it, and a second one closes the first.

### A key in a Mac's chip

On a Mac, an agent's key, or the key of an app that accepts agents, may be in the Mac's Secure Enclave. `asyx agent create` puts an agent's
key there when it can. An app's key is there when the app's developer asked for it with `--key chip`, or when asyx 0.19.0 or 0.20.0 made the app: those put it
there without being asked, and it stays there until you run `asyx app renew <id> --key file`. On Windows 10 and 11 the chip is the computer's TPM 2.0,
and everything here is the same. The module holds no chip code: it starts
asyx's key helper as a child and talks to it over the child's input and output, with no socket file, in the numbered form of
[the helper's own page](https://github.com/asyx-ai/asyx/blob/main/go/keys/FORM.md). With `ASYX_KEYS=file` it never starts the helper and reads every key from a file.

## Make an app

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

The `asyx` command makes the app, once for each installation of your program:

```sh
asyx app create --ref my-app --accepts-agents --own --name "My app" --json
```

The answer has the app's id, which your program keeps in its settings. `--ref` is your program's own id for its installation: the same one gives the same app
again. `--own` makes an app of your own; without it the app is Onty's, which Onty makes itself when it is installed. The app needs the plan Agents & Apps, and
Agents on for the computer. No agent belongs to it: any agent can visit it, and you decide whom you let in.

### Where your app's key is kept

You, the developer of the app, decide it:

| Command | What it does |
| --- | --- |
| `asyx app create --ref <id> --accepts-agents --own --name <name>` | the key is in a file, on every computer |
| `asyx app create --ref <id> --accepts-agents --own --name <name> --key chip` | the key is in the computer's chip, on a Mac or on Windows; without a chip it is refused with `chip_not_available`, and no app is made |
| `asyx app renew <id> --key chip`, or `--key file` | a new key in the other place, for the same app |

- **Use `--key chip` only when your program has this module at `v0.5.0` or later.** An older module reads an app's key only from a file, and
  gives `key_missing` for one in the chip. `asyx` cannot check your program, so check it first.
- **The choice is kept with the app.** Every later key goes to the same place until you ask for the other one.
- **A program that is running needs no restart.** It uses the new key at its next call. A renewal that fails leaves a key that works, in
  the place where it was. Only when the network is lost just as the new key is first used can `asyx app renew` fail with the new key already
  in its place: the next `asyx` or `@asyx/agent` call then asks Asyx which key counts and keeps that one.
- An `asyx` that does not know `--key` refuses the option, so look at `asyx --version` before you pass it.
- When a later `asyx` keeps the key in a form this module does not know, each call made as the app gives `module_too_old`: build your program with a newer
  version of this module.

## Make an independent agent, or one for an app

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

The `asyx` command makes agents too:

| Command | What it makes |
| --- | --- |
| `asyx agent create --slug release-notes` | an independent agent: it belongs to no app, and counts in the plan Agents & Apps |
| `asyx agent create --slug release-notes --app <id>` | an agent that belongs to that app, as Onty's agents do; it counts in the Onty plan |

Both can visit any app that accepts agents. An app of your own has no agents that belong to it.

## An agent's identity

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

An agent has an id, such as `agent_0A1B2C3D4E5F`, and a permanent name, such as `asyx-agt-7F3A-CB0C82C08359`. Asyx makes both, and they never change. Its key is
made on its computer and never leaves it, and Asyx issues its certificate. A slug is its owner's own short name for it, which can change. The calls of this module take
the id: `asyx agent list` shows it.

## Visit an app

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

An agent can visit any app that accepts agents, whoever's it is. `VisitApp` reads the app's card at the address of the request, asks Asyx for a token
for that app and that address, and sends the request with it. An independent agent can do it, and so can one that belongs to an app.
Onty itself takes no visits yet.

```go
package myapp

import (
	"context"
	"io"
	"net/http"

	"asyx.ai/agent"
)

var asyx agent.Client // one for the whole program

func ordersOf(ctx context.Context, agentID string) (status int, body []byte, err error) {
	request, err := http.NewRequest(http.MethodGet, "https://orders.example/orders", nil)
	if err != nil {
		return 0, nil, err
	}
	answer, err := asyx.VisitApp(ctx, agentID, request)
	if err != nil {
		return 0, nil, err
	}
	defer answer.Body.Close()
	body, err = io.ReadAll(answer.Body)
	return answer.StatusCode, body, err // the app decides whether it lets the agent in: look at the status
}
```

The address is `https`, or `http` on this computer itself: `localhost`, a name under it, `127.0.0.1` or `[::1]`. A card that names another
address than the one called stops the visit with `other_address`, and no token is asked for. No redirect is followed. The token is good for that app at that
address, for five minutes; it is held in memory, and neither the answer nor an error has it. When Asyx gives no token, `Code` is `refused` and
`Reason` says why: `app_not_found`, `app_not_active`, `app_takes_no_visits`, or `too_many_visits` after 100 different apps in an hour.

## Check an agent's token

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

**The check says who the agent is, and lets nobody in**: whom you let in is yours to decide. Give your app's id and its address, both from your
settings and never from the request. Then only a token for that address counts, so one that another site was given is refused at yours:

```go
package myapp

import (
	"context"

	"asyx.ai/agent"
)

func whoVisits(ctx context.Context, token string) (agent.Agent, error) { // the word after "Bearer " in the Authorization header
	return asyx.CheckAgentToken(ctx, token, "app_0A1B2C3D4E5F", agent.AtAddress("https://orders.example"))
}
```

`Agent` has the agent's `ID`, `Account`, `ComputerID` and permanent `Name`, `Home`, the app it belongs to, `SameAccount`, whether you and it are of one Asyx account, and `Slug`, its owner's
name for it, only then. Agents find your app by its card: answer a GET of `/.well-known/asyx-app` at your address with the JSON
`{"app":"app_0A1B2C3D4E5F","address":"https://orders.example"}`.

An app that has agents of its own, as Onty does, gets tokens with no address from them, and checks those with its id alone:

```go
package myapp

import "context"

func whoAsks(ctx context.Context, token, appID string) (agentID string, err error) {
	who, err := asyx.CheckAgentToken(ctx, token, appID)
	if err != nil {
		return "", err
	}
	return who.ID, nil
}
```

## Get an agent's token

This is for an agent that belongs to an app, as Onty's agents do: the token is for that app. An independent agent has no app of its own and is refused with the
reason `no_onty`: use [`VisitApp`](#visit-an-app).

Ask each time a token is needed: the one that is held is given again until it is time for a new one.

```go
package myapp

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

**For Onty alone:** the sizes of its projects can go with the question, in whole MB and without a name or an id. They are sent only when Asyx is asked: with a
token that is held nothing goes out, and `Usage` of the answer is empty. Else it is `taken` or `refused`. A refused usage never refuses the
token: Asyx takes at most six in 24 hours for one Onty. A usage of another shape is an error that names the field, and nothing is sent.

```go
package myapp

import (
	"context"

	"asyx.ai/agent"
)

func tokenWithSizes(ctx context.Context, agentID string, projects []int, database int) (token string, taken bool, err error) {
	given, err := asyx.AgentToken(ctx, agentID, agent.WithUsage(agent.Usage{Format: 1, Projects: projects, Database: database}))
	return given.Token, given.Usage == "taken", err
}
```

## Onty's sign-in: say where the browser comes back to

**This section and the next two are for Onty alone.** For an app of your own Asyx refuses these calls with the reason `not_onty`: sign people in there in your own way.

`AskAsApp` asks Asyx a question with the app's own certificate. With it Onty says where a browser comes back to after a sign-in.

```go
package myapp

import "context"

func sendReturnAddress(ctx context.Context, appID string) error {
	_, err := asyx.AskAsApp(ctx, appID, "return_address", map[string]any{
		"returnAddress": "http://localhost:4000/signed-in",
	})
	return err
}
```

## Onty's sign-in: start it

The answer names the account that the Onty belongs to. Keep it with the request value: the ticket is checked against both. `state` is a
random value for this browser, of 22 to 128 letters, digits, `-` or `_`; it never goes to Asyx over the connection, and comes back with
the code. `rand.Text()` gives both values.

```go
package myapp

import (
	"context"
	"crypto/rand"
)

type signIn struct{ account, requestValue, state string }

func startSignIn(ctx context.Context, appID string) (signIn, string, error) {
	s := signIn{requestValue: rand.Text(), state: rand.Text()}
	started, err := asyx.StartSignIn(ctx, appID, s.requestValue)
	if err != nil {
		return signIn{}, "", err
	}
	s.account = started.Account
	return s, started.SignInAddress + "&state=" + s.state, nil // send the browser there
}
```

## Onty's sign-in: exchange its code and check the person's ticket

The browser comes back with `code` and `state`. Compare `state` with the one that was kept before this. A code works once, for one
minute. Use a request value once: forget it with the first ticket that is accepted for it.

```go
package myapp

import (
	"context"

	"asyx.ai/agent"
)

func finishSignIn(ctx context.Context, appID, code string, s signIn) (agent.Person, error) {
	given, err := asyx.ExchangeSignInCode(ctx, appID, code)
	if err != nil {
		return agent.Person{}, err
	}
	return asyx.CheckSignInTicket(ctx, given.Ticket, agent.SignIn{
		AppID:    appID,
		Account:      s.account,
		RequestValue: s.requestValue,
	})
}
```

## Test with the stand-in

`asyx.ai/agent/agenttest` plays Asyx, so a test needs no account and no network. It has one Onty and one agent in a folder of its own,
and signs with a key of its own, so nothing of it passes as real.

```go
package myapp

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
with `refused`, and `Questions()` counts what was asked. The agent also visits: an app of your test at an address of this computer whose card names
`agenttest.VisitedAppID` gets its token, and checks it with the same `Client()`.

## Refusals

A refusal is an `*agent.Error`: `Code` is one of the fixed codes below, `Message` is a sentence for a person. When Asyx itself refused,
`Reason` is its own fixed code, and the sentence is Asyx's.

```go
package myapp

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
| `app_not_here` | this app is not on this computer, or its files are not whole |
| `agent_not_here` | this agent is not on this computer, or its files are not whole |
| `key_missing` | the private key is missing or cannot be read |
| `module_too_old` | the app's key is kept in a newer form than this module can read: build the program with a newer version |
| `app_stopped` | AWS does not take the app's certificate: it or its computer was removed, or agents are off |
| `agent_stopped` | AWS does not take the agent's certificate: it is paused, it, its app or its computer was removed, or agents are off |
| `unreachable` | no network, or no answer in time |
| `bad_answer` | Asyx's answer does not fit the question |
| `keys_unreachable` | Asyx's public keys cannot be read now, so nothing was checked |
| `ticket_refused` | the person's ticket is not good; the sentence says why, and `Kind` is the fixed reason |
| `app_unreachable` | the app that is visited cannot be reached, or did not answer in time |
| `no_card` | the address shows no card of an app that accepts agents, so no token was asked for |
| `other_address` | the card names another address than the one called, so no token was asked for |
| `token_refused` | the agent's token is not good; the sentence says why, and `Kind` is the fixed reason |
| `not_approved` | the computer is not approved, or the certificate is not the current one |
| `agents_off` | agents are off for this computer |
| `no_plan` | the account has no plan that includes this |
| `version_too_old` | Asyx does not know this question |
| `key_try_again` | the computer's chip does not answer now: try again |
| `key_run_setup` | this key does not work on this computer: run `asyx setup`. On Windows also after the TPM was cleared, Windows was reset, or some updates of the chip's firmware |
| `key_reinstall_asyx` | the asyx key helper is missing, does not start or is too old: install asyx again |
| `refused` | Asyx refused for another reason: read `Reason` |

### An agent that was removed

When Asyx has removed an agent, alone or with its app, and says so, `AgentToken` gives `refused`, and `Reason` says which: `agent_removed`
or `app_removed`. A removal is for good, so a program can stop using the agent then.

The `asyx` command and `@asyx/agent` move the folder of a removed agent to `~/.asyx/old/agents/<id>/`, the removed place, with the code in it.
The module looks there first and answers that code without asking Asyx. So **the answer is the same without a network, but only for an
agent that is already in the removed place**. Until its folder has moved it is as any other agent:

- a token that is held is given again, as long as it would be otherwise;
- when Asyx is asked and its certificate is already off, the call gives `agent_stopped`, which does not say whether it was removed;
- a call without a network, and with no token held, gives `unreachable`.

The module only reads: it never moves the folder itself, also not when Asyx tells it of the removal. Then the next call asks Asyx again. A
program that must remember a removal keeps its own record of it.

`asyx app remove` deletes the removed app's own folder. So a call signed as that app, such as `AskAsApp` or `StartSignIn`, gives
`app_not_here`, while an agent of the app gives `refused` with `app_removed`.

```go
package myapp

import (
	"errors"

	"asyx.ai/agent"
)

func isRemoved(err error) bool {
	refusal, ok := errors.AsType[*agent.Error](err)
	return ok && refusal.Code == agent.CodeRefused && (refusal.Reason == "agent_removed" || refusal.Reason == "app_removed")
}
```

### The kind of a refused ticket or token

A refused ticket or token also carries `Kind`. A program compares `Kind`; the sentence is for people. The kinds are `not_a_ticket`, `not_a_token`, `key_not_published`, `signature_wrong`, `issuer_wrong`, `not_for_a_person`, `not_for_an_agent`, `other_onty`, `other_address`, `address_not_named`, `address_missing`, `other_account`, `other_sign_in`, `life_wrong`, `from_the_future`, `ended` and `person_incomplete`. Any other code has an empty `Kind`.

```go
package myapp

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
number. Your program stays on the version its `go.mod` names until you change it. Before you do, read the [release notes](./CHANGELOG.md) and this page again,
build the program and run its tests. A number is used once: a version stays what it is, and a correction is a new number. A version with a
serious fault is withdrawn by a higher one: Go then no longer picks it by itself, and tells whoever uses it.
