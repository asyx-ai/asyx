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

const agent = await createAgent({ name: 'Agent 1', timeoutMs: 60_000 });
console.log(agent.id, agent.name);
```

The agent's P-256 key is made on this computer and never leaves it. Only the certificate request is sent. The key and
the certificate are kept in `~/.asyx/agents/<id>/`, readable by you alone.

When the answer is lost, call it again with the same name: it sends the same request and does not make a second agent.

When Onty has an identity on this computer, the agent belongs to it, and `agent.serviceId` says which one. With more than one
Onty, name it: `createAgent({ name: 'Agent 1', service: 'service_0A1B2C3D4E5F' })`.

## Give Onty its identity

```js
import { createService, listServices, askAsService } from '@asyx/agent';

const onty = await createService({ ref: 'my-onty' }); // the command asyx service create
console.log(onty.id, onty.name, onty.agents); // agents: the ids of the agents that belong to it

await listServices(); // [{ id, ref, name, state: 'made' | 'not_finished', computerId, dir }], read from this computer's files
```

`ref` is Onty's own id for its installation. The same `ref` on this computer gives the same identity again and writes nothing
new. Without `name` it takes the computer's name. The key and the certificate are kept in `~/.asyx/services/<id>/`.

`askAsService({ id, command, message })` asks Asyx one question as Onty, with Onty's own certificate: it connects, asks, takes
the answer and leaves. An Onty has one connection, so ask from one process at a time. Loading the package connects nothing.

## Get an agent's token

```js
import { getToken } from '@asyx/agent';

const { token, expiresAt } = await getToken('agent_0A1B2C3D4E5F');
```

The token tells the agent's Onty which agent it is. Onty checks it by itself with the public keys at
`https://agents.asyx.ai/.well-known/jwks.json`. The answer is `{ agentId, serviceId, token, expiresAt, renewAt }`; `serviceId`
is the Onty the token is for.

`getToken` connects with the agent's own certificate, asks Asyx and leaves. It holds the token in memory and gives the same
one until `renewAt`, then asks for a new one, so call it whenever you need a token. When Asyx cannot be reached, it gives the
held token until that ends; `timeoutMs` sets how long it tries first. The token is a secret: the package writes it to no file and no log. An agent has one connection,
so ask from one process at a time.

When Asyx gives no token, the error's `reason` is Asyx's fixed code and its `message` Asyx's words:

| `reason` | Meaning | Ask again |
| --- | --- | --- |
| `create_in_progress`, `internal_error` | Asyx could not answer just now | In a moment |
| `agent_paused` | The agent is paused | After it is resumed in the Asyx console |
| `agents_off` | Agents are off for the computer | After they are turned on |
| `no_onty_plan` | The account has no plan that includes agents | After the account has one |
| `not_an_active_computer` | The computer is not approved on the account | After `asyx setup` |
| `no_onty` | The agent belongs to no Onty | After Onty has its identity on this computer |
| `agent_removed`, `service_removed` | The agent, or its Onty, was removed | Never |
| `identity_refused` | The certificate is not the agent's current one | Never |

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
to get the plan, and that tunnels work without it. Print it as it comes.

## Errors

`createAgent`, `createService`, `askAsService` and `getToken` throw an `AsyxAgentError`. Its `code` says which refusal it is, and its `message` says what to do:

| `code` | Meaning |
| --- | --- |
| `not_set_up` | Run `asyx setup` on this computer |
| `not_approved` | The computer is no longer on the account; from `getToken`, see the `reason` |
| `agents_off` | Agents are off for this computer |
| `no_plan` | The account has no plan that includes agents; `message` is Asyx's sentence saying where to get it |
| `limit_reached` | All agents of the plan are in use, or its place for Onty is taken |
| `service_needed` | More than one Onty is on this computer; `ontys` lists them |
| `service_not_here` | That Onty is not on this computer, or files of it are missing |
| `ref_on_other_computer` | This Onty has its identity on another computer, named in `computerName` |
| `key_missing` | The key of Onty, or of the agent, is missing on this computer: remove it in the Asyx console and create it again. Removing Onty also removes its agents |
| `service_stopped` | Asyx does not accept Onty's certificate now: Agents off, or the computer or the Onty was removed |
| `agent_not_here` | That agent is not on this computer, or files of it are missing |
| `agent_stopped` | Asyx does not accept the agent's certificate now: it is paused or removed, its Onty was removed, Agents are off, or the computer was removed |
| `version_too_old` | Asyx does not know this request; update the package |
| `unreachable` | Asyx cannot be reached, or did not answer in time |
| `bad_answer` | The answer does not fit the request; try again |
| `folder_busy` | Another `asyx` command is writing in `~/.asyx`; try again |
| `refused` | Any other refusal; `reason` and `message` are Asyx's own |

When Agents is off for the computer, `createAgent` first asks Asyx whether the account has the plan. Without it, it stops
at once with `no_plan`. With it, turning Agents on on the console's Computers page takes a moment to take effect, so the
call keeps trying before it says so. `waitForAgentsMs` sets for how long (default `20_000`).

## Tests without an account

```js
import { createStandIn } from '@asyx/agent/testing';

const asyx = createStandIn({ plan: { name: 'Tester', agents: 1 } });
await createAgent({ home: temporaryHome, transport: asyx.transport });
```

The stand-in answers as Asyx does, in memory. Set `agents`, `plan`, `reachable` or `approved` to see each refusal, and
`statusQuestion: false` for an Asyx that does not answer the plan question. `tokenRefusal: 'agent_paused'`, or any other `reason`
above, refuses `getToken`; its tokens have the form of Asyx's and are signed by no one.

## Files in ~/.asyx

This package and the `asyx` command share one lock, `~/.asyx/.lock`, so two of them can run at the same time.
`@asyx/agent/folder` gives both its lock and its safe writing.
