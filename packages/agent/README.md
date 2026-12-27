# @asyx/agent

**Give an AI agent its own Asyx identity, from your Node.js code.**

An Asyx agent identity is an agent's own name and id, its own key, made and kept on the computer, and its own
certificate, issued by Asyx. The usual way to make one is the command `asyx agent create` of the
[`asyx`](https://www.npmjs.com/package/asyx) CLI. This package is the library behind that command, for doing the same
from your own program.

    npm install @asyx/agent

It needs Node.js 18.17+, a computer set up with `asyx setup`, Agents turned on for that computer in the Asyx console,
and an Onty plan on the account. Asyx checks the plan and the computer on every request. The Onty plan is coming soon:
join the waiting list on your console's [Overview](https://www.asyx.ai/console/overview).

## Create an agent

```js
import { createAgent } from '@asyx/agent'; // or require('@asyx/agent')

const agent = await createAgent({ slug: 'release-notes', timeoutMs: 60_000 });
console.log(agent.id, agent.name, agent.slug); // agent_CB0C82C08359 asyx-agt-7F3A-CB0C82C08359 release-notes
```

Asyx gives every agent its name, which never changes. `slug` is optional and yours: 2 to 32 small letters, digits and hyphens, starting
with a letter and not with `asyx-`, and no other agent of your account may have it. Asyx sees the slug.

The agent's P-256 key is made on this computer and never leaves it. Only the certificate request is sent. The key and
the certificate are kept in `~/.asyx/agents/<id>/`, readable by you alone.

When the answer is lost, call it again with the same slug, or again with none: it sends the same request and does not make a second agent.

To be sure of one agent across retries, make a request id once and give it on every try: `createAgent({ requestId })`. The
same request id gives the same agent, with `agent.repeated` true; a new one after a finished create makes a second agent.

When an app on this computer accepts agents, the agent belongs to it, and `agent.appId` says which one. With more than one
such app, name it: `createAgent({ slug: 'release-notes', app: 'app_AAAAAAAAAAAA' })`.

## Make an app that accepts agents

```js
import { createApp, listApps, askAsApp, removeApp, renewApp } from '@asyx/agent';

const onty = await createApp({ ref: 'my-onty', acceptsAgents: true }); // the command asyx app create --accepts-agents
console.log(onty.id, onty.name, onty.agents); // agents: the ids of the agents that belong to it

await listApps(); // [{ id, ref, name, state: 'made' | 'not_finished', computerId, dir, hasAddress: false, acceptsAgents: true }]
await removeApp(onty.id); // the command asyx app remove: Asyx removes it, then its folder here goes
```

Onty is such an app. `ref` is the program's own id for its installation. The same `ref` on this computer gives the same app again
and writes nothing new. Without `name` it takes the computer's name. The key and the certificate are kept in `~/.asyx/apps/<id>/`,
where `asyx app create` keeps them too.

You, the developer, decide where the app's key is kept. The command takes the same choice as `--key file` or `--key chip`:

```js
await createApp({ ref: 'my-onty', acceptsAgents: true });              // the key is in a file, on every computer
await createApp({ ref: 'my-other', acceptsAgents: true, key: 'chip' }); // in the Mac's Secure Enclave, and nowhere else
await renewApp(id, { key: 'file' });                                   // moves the key of an app: a new key in the place named
```

- **A choice is followed or refused.** When the chip cannot be used, `chip_not_available` is thrown and nothing is changed. No file is used in its place.
- **The choice stays with the app.** Without `key`, `renewApp`, `rekeyApp` and `asyx setup` keep every later key in the same place. `createApp` again
  for the same `ref` moves no key: with the other choice it throws `key_in_other_place`.
- **A program that is running needs no restart.** It uses the new key at its next call. A renewal that fails leaves a key that works, in the place where it was. Only when the network is lost just as the new key is first used can the call fail with the new key already in its place: the next call then asks Asyx which key counts and keeps that one.
- **`asyx` cannot check your program, so check it first.** For a key in the chip it needs `@asyx/agent` 0.8.0 or later, or asyx's Go module v0.5.0 or later.

When `removeApp` has removed an app, the folders of its agents on this computer move to `~/.asyx/old/agents/<agentId>/`, and
`listAgents` no longer gives them. After `unreachable` every folder stays: call it again, as after `agents_not_moved`.
An agent made before its app has no app in its file here: its folder stays until Asyx next answers
`getToken`, `renewAgent` or `rekeyAgent` for it with `agent_removed` or `app_removed`.

`askAsApp({ id, command, message })` asks Asyx one question as Onty, with Onty's own certificate: it connects, asks, takes
the answer and leaves. An Onty has one connection, so ask from one process at a time. Loading the package connects nothing.

## An agent's name and slug

```js
import { currentAgents, findAgent, renameAgent } from '@asyx/agent';

const { agents, stale } = await currentAgents(); // the agents of this computer with their name and slug as Asyx has them now
const { id } = await findAgent('release-notes'); // from an id, a slug or a name
await renameAgent(id, { slug: 'notes' }); // null clears it
```

A slug can change at any time, also in the Asyx console, so these calls ask Asyx. When Asyx cannot be reached, `currentAgents` and
`findAgent` answer from the values kept on this computer and say `stale: true`: they may be old. `renameAgent` works for the agents of this
computer. Its refusals are `bad_slug` for a slug of another form and `slug_taken` for one that another agent has.

## Renew a key and certificate

```js
import { listAgents, renewAgent, renewApp, rekeyAgent, rekeyApp } from '@asyx/agent';

await listAgents(); // [{ id, name, slug, state, computerId, dir, appId, notBefore, notAfter }], read from this computer's files
const { notAfter } = await renewAgent('agent_0A1B2C3D4E5F'); // the command asyx agent renew
```

Nothing renews by itself. `renewAgent` and `renewApp` make a new key on this computer, get a certificate for it under the same id, and
use it at once. From then on the certificate before it no longer works. A refusal is thrown and changes no file,
except that `agent_removed` and `app_removed` move the agent's folder, as [below](#get-an-agents-token).

While it runs, `private.pem.key` and `device.pem.crt` hold a pair that works, and the other pair is beside them. Neither is removed before
Asyx has said which one is current. In the moment the
two files are replaced a program may read a key and a certificate that do not belong together: read both a second time then, as this
package does. When a call was interrupted, the next call of the package, or the next `asyx` command for agents, finishes it or puts the
files back.

`renewApp` and `rekeyApp` take `key: 'file'` or `key: 'chip'`, as [above](#make-an-app-that-accepts-agents).

`rekeyAgent` and `rekeyApp` are for an agent, or an Onty, whose key file is missing on this computer: calls that need the key throw
`key_missing` then. The computer that created it asks, with its own certificate. The id stays the same, and an Onty keeps its agents. After
`unreachable`, call it again. `certificateDates(id)` gives the dates of one certificate.

## Sign a person in to Onty

Onty is a website on its owner's computer. To know who is at the page, it sends the browser to asyx.ai to sign in. Only the owner
of the Asyx account that this Onty belongs to can sign in.

```js
import { randomBytes } from 'node:crypto';
import { startSignIn, exchangeSignInCode, checkSignInTicket } from '@asyx/agent';

const waiting = new Map(); // the sign-ins that Onty started: state -> request value
let ownAccount; // the account of this Onty: kept by Onty for good

// 1. Someone opens Onty without a session: start a sign-in and send the browser to asyx.ai
const requestValue = randomBytes(32).toString('base64url');
const state = randomBytes(32).toString('base64url'); // also in a cookie of this browser
const { account, signInAddress } = await startSignIn(appId, { requestValue });
ownAccount ??= account; // kept at the first sign-in
if (!ownAccount) throw new Error('no account: the ticket could not be checked');
waiting.set(state, requestValue);
const to = new URL(signInAddress);
to.searchParams.set('state', state);
// redirect the browser to `to`

// 2. The browser is back with ?code=...&state=..., and the state is the one in its cookie
const expected = waiting.get(state);
if (!expected) throw new Error('Onty did not start this sign-in');
const { ticket } = await exchangeSignInCode(appId, code);
const person = await checkSignInTicket(ticket, { appId, account: ownAccount, requestValue: expected });
if (!waiting.delete(state)) throw new Error('this sign-in was used already');
// { id, email, account, how: 'passkey' | 'email', signedInAt }: start Onty's own session
```

- **Two random values.** `requestValue` ties the ticket to this sign-in; `state` ties the answer to this browser. Each has 22 to 128
  letters, digits, `-` or `_`. `startSignIn` does not take `state`: Onty adds it to the address, and only the page gets it. The page
  takes no address without it.
- **The address to come back to** is the one this Onty told Asyx, with
  `askAsApp({ id, command: 'return_address', message: { returnAddress } })`. The browser is sent back only there.
- **Time.** The person has until the `expiresAt` of `startSignIn`, five minutes. A code works once, for one minute, and a ticket lasts
  two minutes, so exchange and check at once.
- **A ticket counts only as the answer of `exchangeSignInCode`.** Never take one that a browser or a command brings, also when it
  passes the check.
- **One ticket for a request value.** Onty forgets the request value, in one step, with the first ticket it accepts for it, and takes
  no second one. `checkSignInTicket` cannot know whether a value was used before: that is Onty's to keep.
- **`account`** is the id of the Asyx account this Onty belongs to. `startSignIn` gives it, and it is the same for the Onty's whole
  life. Keep it with the first sign-in. Refuse a ticket whose account differs from the kept one: `checkSignInTicket` does that when
  you pass it the kept one. Without an account the ticket cannot be checked.
- The code and the ticket are secrets: the package writes neither to a file or a log, and no error holds them.

`checkSignInTicket` checks that Asyx signed the ticket, that it is for a person and not an agent, for this Onty, its account and this
request value, and that it has not ended; the computer's clock may be 30 seconds off. It reads Asyx's public keys from
`https://agents.asyx.ai/.well-known/jwks.json`, keeps them in memory for an hour, and reads them again when a ticket names a key that
is not among them, at most once in ten seconds. It throws `ticket_refused` when the ticket does not count, and `keys_unreachable` when
the keys cannot be read now; the ticket is then not accepted, and the same one can be checked again in a moment.

When Asyx refuses one of the two calls, the error's `reason` is Asyx's fixed code and its `message` Asyx's words:

| `reason` | Meaning | What helps |
| --- | --- | --- |
| `code_not_valid` | The code was used, has ended, or is not for a sign-in that this Onty started | Start the sign-in again |
| `too_many_sign_ins` | This Onty started 60 sign-ins in this hour | Wait for the next hour |
| `bad_request_value` | The request value is not 22 to 128 letters, digits, `-` or `_` | Make it as above |
| `create_in_progress`, `internal_error` | Asyx could not answer just now | Start the sign-in again in a moment |
| `no_onty_plan` | The account has no plan that includes Onty | A plan that does |
| `agents_off`, `not_an_active_computer` | Agents are off for the computer, or it is not approved | Turn them on, or run `asyx setup` |
| `onty_removed` | This Onty was removed | Give Onty a new identity |
| `identity_refused` | The certificate is not this Onty's current one | Remove this Onty in the Asyx console and create it again |
| `bad_request` | The request has no request id | Update the package |

Once Asyx has turned Onty's certificate off (Agents off, or the computer or the Onty removed), AWS refuses the connection before Asyx
can answer, and both calls throw `app_stopped`, without a `reason`. After `unreachable` from `exchangeSignInCode`, start the sign-in
again: the code may be used up.

## Get an agent's token

```js
import { getToken } from '@asyx/agent';

const { token, expiresAt } = await getToken('agent_0A1B2C3D4E5F');
```

The token tells the agent's Onty which agent it is. Onty checks it by itself with the public keys at
`https://agents.asyx.ai/.well-known/jwks.json`. The answer is `{ agentId, appId, name, slug, token, expiresAt, renewAt }`; `appId`
is the Onty the token is for. `name` is the agent's permanent name, and `slug` the one its owner gave it as it was when Asyx gave the
token, or null.

`getToken` connects with the agent's own certificate, asks Asyx and leaves. It holds the token in memory and gives the same
one until `renewAt`, then asks for a new one, so call it whenever you need a token. When Asyx cannot be reached, it gives the
held token until that ends; `timeoutMs` sets how long it tries first. The token is a secret: the package writes it to no file and no log. An agent has one connection,
so ask from one process at a time.

Onty can send the sizes of its projects with the request, without a name or an id:

```js
const { usage } = await getToken('agent_0A1B2C3D4E5F', { usage: { format: 1, projects: [840, 96, 12], database: 1204 } });
```

`projects` has one size in whole MB for each project, at most 1,000, and `database` the whole database's. They go out only when
Asyx is asked for a token, and `usage` of the answer is then `'taken'` or `'refused'`; with a held token nothing is sent and the answer has no
`usage`. A refused usage never refuses the token: Asyx takes at most six in 24 hours for one Onty. A usage of another shape throws a
`TypeError` that names the field, and nothing is sent.

When Asyx gives no token, the error's `reason` is Asyx's fixed code and its `message` Asyx's words:

| `reason` | Meaning | Ask again |
| --- | --- | --- |
| `create_in_progress`, `internal_error` | Asyx could not answer just now | In a moment |
| `agent_paused` | The agent is paused | After it is resumed in the Asyx console |
| `agents_off` | Agents are off for the computer | After they are turned on |
| `no_onty_plan` | The account has no plan that includes agents | After the account has one |
| `not_an_active_computer` | The computer is not approved on the account | After `asyx setup` |
| `no_onty` | The agent belongs to no Onty | After Onty has its identity on this computer |
| `agent_removed`, `app_removed` | The agent, or its Onty, was removed | Never |
| `identity_refused` | The certificate is not the agent's current one | Never |

After `agent_removed` or `app_removed`, also from `renewAgent` and `rekeyAgent`, the agent's folder is in `~/.asyx/old/agents/<agentId>/`,
with the reason and the time in its `removed.json`. Nothing is deleted, and nothing there is used again. Each later `getToken`,
`renewAgent` or `rekeyAgent` for that agent is refused with the same `reason` at once, without asking Asyx, and `listAgents` no longer gives it.

Once Asyx has stopped an agent (the agent is paused or removed, its Onty was removed, Agents are off, or the computer was removed), it turns
the agent's certificate off. AWS then refuses the agent's connection before Asyx can answer, so `getToken` throws
`agent_stopped`, without a `reason`, and its message sends the owner to the page Agents in the Asyx console. The fixed codes
above come only on a connection Asyx answers. `agent_stopped` is thrown only when AWS refuses the agent's connection: no
answer in time or no network is `unreachable`, never `agent_stopped`, and a held token that has not ended is still returned
then. A caller such as Onty treats `agent_stopped` as "stopped at Asyx: see the console". `computerStatus()` says whether it is
the computer or Agents; if both are fine, the agent itself is paused or removed, as the Asyx console shows.

## Ask how the computer stands

```js
import { computerStatus } from '@asyx/agent';

await computerStatus();
// { setUp: true, computerId: 'cli_ABC123DEF456', approved: 'yes', agents: 'yes', ontyPlan: 'yes', error: null }
```

On a computer that is not set up it asks nothing. It asks on the computer's own identity topics, so it learns the plan
with Agents off too. Without the plan, `ontyPlan` is `'no'` and `ontyPlanMessage` is Asyx's sentence for the person: where
to get the plan, and that tunnels work without it. Print it as it comes. When the plan includes Onty, its place is free
and this computer has no Onty, `ontyHint` is Asyx's line for how to install it here; print it as it comes too.

## Errors

The calls that ask Asyx, and `checkSignInTicket`, throw an `AsyxAgentError`. Its `code` says which refusal it is, and its `message` says what to do:

| `code` | Meaning |
| --- | --- |
| `not_set_up` | Run `asyx setup` on this computer |
| `not_approved` | The computer is no longer on the account; from `getToken`, see the `reason` |
| `agents_off` | Agents are off for this computer |
| `no_plan` | The account has no plan that includes agents; `message` is Asyx's sentence saying where to get it |
| `limit_reached` | All agents of the plan are in use, or its place for Onty is taken |
| `app_needed` | More than one Onty is on this computer; `ontys` lists them |
| `app_not_here` | That Onty is not on this computer, or files of it are missing |
| `ref_on_other_computer` | This Onty has its identity on another computer, named in `computerName` |
| `key_missing` | The key of Onty, or of the agent, is missing on this computer: `rekeyAgent` or `rekeyApp` gives it a new one. Or remove it in the Asyx console and create it again; removing Onty also removes its agents |
| `key_here` | From `rekeyAgent` and `rekeyApp`: the key is on this computer, so nothing was changed; renew it instead |
| `chip_not_available` | The app's key is to be in the Mac's chip, and the chip or the key helper cannot be used, or `ASYX_KEYS=file` is set. Nothing was changed; `key: 'file'` keeps it in a file |
| `key_in_other_place` | From `createApp`: this `ref` has an app here, `appId`, whose key is in the other place; `renewApp` with `key` moves it |
| `module_too_old` | The app's key is kept in a newer form than this package can read: upgrade it |
| `app_stopped` | Asyx does not accept Onty's certificate now: Agents off, or the computer or the Onty was removed |
| `agent_not_here` | That agent is not on this computer, or files of it are missing |
| `agent_stopped` | Asyx does not accept the agent's certificate now: it is paused or removed, its Onty was removed, Agents are off, or the computer was removed |
| `ticket_refused` | From `checkSignInTicket`: the ticket does not count; `message` says why, and `kind` is the fixed reason |
| `keys_unreachable` | From `checkSignInTicket`: Asyx's public keys cannot be read now, so the ticket was not checked; try again in a moment |
| `version_too_old` | Asyx does not know this request; update the package |
| `unreachable` | Asyx cannot be reached, or did not answer in time |
| `bad_answer` | The answer does not fit the request; try again |
| `folder_busy` | Another `asyx` command is writing in `~/.asyx`, or renewing the same certificate; try again |
| `agents_not_moved` | From `removeApp`: Asyx removed the app, but the files of an agent of it could not be moved on this computer; call it again |
| `refused` | Any other refusal; `reason` and `message` are Asyx's own |

A `ticket_refused` also carries `kind`, a fixed code for the reason. A program compares `kind`; `message` is for people. The kinds of a ticket are `not_a_ticket`, `key_not_published`, `signature_wrong`, `issuer_wrong`, `not_for_a_person`, `other_onty`, `other_account`, `other_sign_in`, `life_wrong`, `from_the_future`, `ended` and `person_incomplete`. The contract names two more, `not_a_token` and `not_for_an_agent`, for the check of an agent's token, which `@asyx/agent` does not have. Any other code has no `kind`.

```js
try {
  await checkSignInTicket(ticket, { appId, account, requestValue });
} catch (e) {
  if (e.code === 'ticket_refused' && e.kind === 'ended') {
    // start the sign-in again
  }
}
```

When Agents is off for the computer, `createAgent` first asks Asyx whether the account has the plan. Without it, it stops
at once with `no_plan`. With it, turning Agents on on the console's Computers page takes a moment to take effect, so the
call keeps trying before it says so. `waitForAgentsMs` sets for how long (default `20_000`).

## Tests without an account

```js
import { createStandIn } from '@asyx/agent/testing';

const asyx = createStandIn({ plan: { name: 'Tester', agents: 1 } });
await createAgent({ home: temporaryHome, transport: asyx.transport });
```

The stand-in answers as Asyx does, in memory, renewals and new keys too. Set `agents`, `plan`, `reachable` or `approved` to see each refusal, and
`statusQuestion: false` for an Asyx that does not answer the plan question. `tokenRefusal: 'agent_paused'`, or any other `reason`
above, refuses `getToken`; its tokens have the form of Asyx's and are signed by no one.

A sign-in to Onty, with the stand-in as the page at asyx.ai:

```js
const { signInAddress } = await startSignIn(onty.id, { requestValue, transport: asyx.transport });
const { code } = asyx.openSignInPage(`${signInAddress}&state=${state}`); // the owner signs in
const { ticket } = await exchangeSignInCode(onty.id, code, { transport: asyx.transport });
await checkSignInTicket(ticket, { appId: onty.id, account: 'stand-in', requestValue, keys: asyx.ticketKeys });
```

`signInRefusal: 'code_not_valid'`, or any other `reason` of the two calls, refuses both, and `person` says who signs in. The stand-in signs
its tickets with a key of its own, so they pass only with `keys: asyx.ticketKeys`. Pass `keys` in tests alone: without it the check uses
Asyx's published keys, which refuse every ticket of the stand-in.

## Files in ~/.asyx

This package and the `asyx` command share one lock, `~/.asyx/.lock`, so two of them can run at the same time.
`@asyx/agent/folder` gives both its lock and its safe writing.
