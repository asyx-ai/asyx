# @asyx/agent

Give an AI agent its own Asyx identity, from a computer set up with `asyx setup`. Node 18.17+.

    npm install @asyx/agent

It can do nothing until agents are enabled: the account needs an Onty plan, and Agents must be on for the
computer in the Asyx console. Asyx checks both on every request. Most people use it through the command
`asyx agent create`.

## Create an agent

```js
import { createAgent } from '@asyx/agent'; // or require('@asyx/agent')

const agent = await createAgent({ name: 'Agent 1', timeoutMs: 60_000 });
console.log(agent.id, agent.name);
```

The agent's P-256 key is made on this computer and never leaves it. Only the certificate request is sent. The key and
the certificate are kept in `~/.asyx/agents/<id>/`, readable by you alone.

When the answer is lost, call it again with the same name: it sends the same request and does not make a second agent.

## Ask how the computer stands

```js
import { computerStatus } from '@asyx/agent';

await computerStatus();
// { setUp: true, computerId: 'cli_ABC123DEF456', approved: 'yes', agents: 'yes', ontyPlan: 'yes', error: null }
```

On a computer that is not set up it asks nothing. While Agents is off, Asyx cannot be asked about the plan, so
`ontyPlan` is `'unknown'`.

## Errors

`createAgent` throws an `AsyxAgentError`. Its `code` says which refusal it is, and its `message` says what to do:

| `code` | Meaning |
| --- | --- |
| `not_set_up` | Run `asyx setup` on this computer |
| `not_approved` | The computer is no longer on the account |
| `agents_off` | Agents are off for this computer |
| `no_plan` | Agents are not enabled for the account |
| `limit_reached` | All agents of the plan are in use |
| `version_too_old` | Asyx does not know this request; update the package |
| `unreachable` | Asyx cannot be reached, or did not answer in time |
| `bad_answer` | The answer does not fit the request; try again |
| `folder_busy` | Another `asyx` command is writing in `~/.asyx`; try again |
| `refused` | Any other refusal; `reason` and `message` are Asyx's own |

Turning Agents on takes a moment to reach AWS. A call that finds Agents off goes on trying for 20 seconds before it
says so. Change that with `waitForAgentsMs`.

## Tests without an account

```js
import { createStandIn } from '@asyx/agent/testing';

const asyx = createStandIn({ plan: { name: 'Tester', agents: 1 } });
await createAgent({ home: temporaryHome, transport: asyx.transport });
```

The stand-in answers as Asyx does, in memory. Set `agents`, `plan`, `reachable` or `approved` to see each refusal.

## Files in ~/.asyx

This package and the `asyx` command share one lock, `~/.asyx/.lock`, so two of them can run at the same time.
`@asyx/agent/folder` gives both its lock and its safe writing.
