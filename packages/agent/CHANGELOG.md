# Changelog of @asyx/agent

Every release of the `@asyx/agent` package, newest first. How to use it: [README](./README.md).

## 0.7.0

**One kind of app** — Onty is now an app that accepts agents, made as `asyx app create --accepts-agents` makes it and kept in
`~/.asyx/apps/<id>/`, never in `~/.asyx/services`. Every name of a service becomes the name of an app:

| Before | Now |
| --- | --- |
| `createService({ ref, name })` | `createApp({ ref, name, acceptsAgents: true })` |
| `listServices()` | `listApps()`, whose items also say `hasAddress: false` and `acceptsAgents: true` |
| `renewService(id)` | `renewApp(id)` |
| `rekeyService(id)` | `rekeyApp(id)` |
| `askAsService(options)` | `askAsApp(options)` |
| `createAgent({ service })` | `createAgent({ app })` |
| `serviceId` | `appId` |
| `service_` ids | `app_` ids |
| `service_needed`, `service_not_here`, `service_files_missing`, `service_stopped`, `service_key_here`, `service_removed`, `service_exists`, `service_id_taken` | `app_needed`, `app_not_here`, `app_files_missing`, `app_stopped`, `app_key_here`, `app_removed`, `app_exists`, `app_id_taken` |
| `CreatedService`, `ListedService` | `CreatedApp`, `ListedApp` |

**Repeats** — `createAgent` takes `requestId`: the same request id gives the same agent again. `createAgent` and `createApp` answer `repeated`, true when Asyx gave back what it had made already.

**Removing an app** — `removeApp(id)` gives an app that accepts agents back to Asyx from its own computer, and then removes its folder.

**Stand-in** — `@asyx/agent/testing` takes `plan.apps` in place of `plan.services`, and refuses a full plan with `plan_refused`.

## 0.6.0

**A new key and certificate** — `renewAgent(id)` and `renewService(id)` give an agent, or Onty, a new key and certificate under the same
id, when you ask for it. The new certificate is used in the same call, and that ends the one before it. A refusal changes no file. What an
interrupted call left is finished or put back by the next call of the package.

**A key that is missing** — `rekeyAgent(id)` and `rekeyService(id)` do it for one whose key file is missing on this computer.

**The certificates' dates** — `listAgents()` reads the agents on this computer with the dates of their certificates, and
`certificateDates(id)` those of one agent or Onty.

**Reading while a key is replaced** — a key and a certificate that do not belong together are read a second time before a call fails.

**New code** — `key_here`: the key is not missing, so `rekeyAgent` and `rekeyService` change nothing.

**Stand-in** — `@asyx/agent/testing` renews and gives new keys as Asyx does.

**The kind of a refused ticket** — `checkSignInTicket` throws `ticket_refused` with `kind`, a fixed code for the reason. The code and the sentence stay as they are.

## 0.5.0

**Signing in to Onty** — `startSignIn(serviceId, { requestValue })` starts a sign-in over Onty's own connection and
gives the address of the page at asyx.ai to send the browser to; it also gives `account`, the id of the Asyx account
this Onty belongs to. `exchangeSignInCode(serviceId, code)` exchanges the code the browser brings back for a ticket. A
refusal carries Asyx's fixed code in `reason` (`code_not_valid`, `too_many_sign_ins`, …) and Asyx's words in `message`.

**Checking the ticket** — `checkSignInTicket(ticket, { serviceId, account, requestValue })` checks it in full with Asyx's public keys
and gives who signed in, the account, how and when.

**New codes** — `ticket_refused` and `keys_unreachable`, both from `checkSignInTicket`.

**Stand-in** — `@asyx/agent/testing` starts sign-ins, plays the page (`openSignInPage`), gives tickets signed with its own key
(`ticketKeys`) and each refusal (`signInRefusal`); `person` is who signs in.

## 0.4.1

**What `agent_stopped` says** — once Asyx has stopped an agent (paused, removed, its Onty removed, Agents off, computer removed),
`getToken` gives `agent_stopped`: AWS refuses the agent's connection before Asyx can answer, so the fixed codes come only on a
connection Asyx answers. Its message sends the owner to the page Agents in the Asyx console. No answer in time or no network is
`unreachable`, never `agent_stopped`, and a held token that has not ended is still returned then. Onty treats `agent_stopped`
as "stopped at Asyx: see the console".

## 0.4.0

**An agent's token** — `getToken(agentId)` gives the agent's token for its Onty, with `expiresAt` and `renewAt`. It connects with
the agent's own certificate, asks Asyx and leaves. The token is held in memory until Asyx's time to ask again.

**Why there is no token** — a refusal carries Asyx's fixed code in `reason` (`agent_paused`, `agent_removed`, `no_onty`, …) and
Asyx's words in `message`.

**New codes** — `agent_not_here` and `agent_stopped`.

**Stand-in** — `@asyx/agent/testing` gives tokens and each refusal (`tokenRefusal`, `tokenHours`, `certificatesStopped`, and
`paused` or `removed` on an agent of `agentsMade`).

## 0.3.0

**Onty's identity** — `createService({ ref, name })` gives Onty its own identity on this computer, kept in
`~/.asyx/services/<id>/`. The same `ref` gives the same identity again. `listServices()` reads the ones on this computer.

**Agents belong to their Onty** — `createAgent` takes `service`, the id of the Onty the agent belongs to, and gives `serviceId`.
Without `service` it is the one Onty on the computer.

**Onty's own connection** — `askAsService({ id, command })` asks Asyx one question with Onty's certificate and leaves.

**New codes** — `service_needed`, `service_not_here`, `ref_on_other_computer`, `key_missing` and `service_stopped`.

**Stand-in** — `@asyx/agent/testing` makes Onty's identity too (`servicesMade`, `plan.services`) and takes Onty's connection.

## 0.2.0

**Says when the plan is missing** — when the account has no plan that includes agents, `createAgent` stops at once with
`no_plan` and Asyx's sentence saying where to get the plan, instead of waiting for a switch the console does not show.
With the plan and Agents off, it says to turn Agents on on the console's Computers page.

**The plan in every state** — `computerStatus` asks Asyx one question on the computer's own identity topics, so
`ontyPlan` is `'yes'` or `'no'` with Agents off too. Without the plan, `ontyPlanMessage` carries Asyx's sentence.

**Stand-in** — `@asyx/agent/testing` answers the new question too (`statusQuestion`), says the plan's limits in Asyx's
words, and takes `plan.active`, the number of active agents.

## 0.1.0

The first release: `createAgent`, `computerStatus`, `@asyx/agent/folder` and the stand-in `@asyx/agent/testing`.
