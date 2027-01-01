# Changelog of @asyx/agent

Every release of the `@asyx/agent` package, newest first. How to use it: [README](./README.md).

## 0.12.1

**The README names `@asyx/tunnel`** — for an app that opens tunnels. Nothing else changed.

## 0.12.0

**The README names the Go module** — a program in Go uses `asyx.ai/agent`: `go get asyx.ai/agent`.

**Keys in the chip of a Windows computer** — on Windows 10 and 11 with a TPM 2.0, `createAgent`, `renewAgent` and `rekeyAgent` make an agent's key in the computer's chip, as on a Mac, and `key: 'chip'` works for an app. It needs asyx's key helper, which comes with asyx. The codes are the same; on Windows their messages say "this computer" where a Mac's say "this Mac".

**A repair on Windows** — in a home folder with a letter such as ë or ł in its name, what this package removes is really gone.

## 0.11.0

This version is for any app that accepts agents, and for agents that belong to no app. **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan. What Onty uses works as before.

**Independent agents** — `createAgent()` without `app` makes an independent agent: it belongs to no app, also on a computer with Onty, and counts in the plan Agents & Apps. The answer has `place`, `{ number, of, plan }`, which says which of the agents of the plan it is. With `app` the agent belongs to that app, as before. An agent belongs to an app only when you name the app: creating an app changes no agent that is there already, so `agents` of a new app is empty, and an agent created before keeps the app it has. Asyx no longer answers `app_needed`; the code stays for an older Asyx.

**An app of your own that accepts agents** — `createApp({ ref, name, acceptsAgents: true, own: true })` makes it. It needs a `name`, the plan Agents & Apps and Agents on for this computer. `createApp`, `listApps` and `removeApp` give `own: true` for it. Without `own` the app is Onty's, as before.

- No agent belongs to it: `createAgent({ app })` with its id is refused with the reason `app_has_no_agents`, and `removeApp` removes the app alone.
- Onty's sign-in is not for it: the calls are refused with the reason `not_onty`.
- A `ref` keeps the kind of app it was first used for. For the other kind `createApp` throws `app_other_kind`.
- Beyond 1,000 such apps in one account, or 100 made in an hour, `createApp` throws `limit_reached` with the reason `too_many_apps`.

**An agent visits any app that accepts agents** — `visitApp(agentId, url, { method, headers, body })` reads the app's card at that address, asks Asyx for a token for that app and that address, and sends the request with it. The app can be of any account, and the agent can be an independent agent or belong to an app. Onty itself takes no visits yet. A card that names another address stops the call with `other_address` before any token is asked for. Only `https`, or `http` on this computer. New codes: `app_unreachable`, `no_card`, `other_address`; new reasons from Asyx: `app_not_found`, `app_not_active`, `app_takes_no_visits`, `too_many_visits`, `bad_app`, `bad_door`.

**An app checks who the agent is** — `appCard({ appId, address })` makes the card, for `/.well-known/asyx-app`. `checkAgentToken(token, { appId, address })` checks the token an agent brings and gives `agentId`, `account`, `computerId`, `name`, `home`, `slug` and `sameAccount`. It lets nobody in: that is yours to decide. A token that does not count is refused with `token_refused` and a `kind`, three of them new: `other_address`, `address_not_named` and `address_missing`.

**An agent's token says more** — its permanent name, the app it belongs to (`home`), whether the agent and the app are of the same account, its public key, and its slug for an app of its own account. What was in it before is unchanged, and `getToken` is called as before.

**The messages say what is true for your app** — a refusal calls Onty "Onty" and an app of your own "app". An independent agent that asks for a token and names no app is told to name the app and its address; the code is still `no_onty`. No code changed: a program that compares `code`, `reason` or `kind` works as before.

**The README is written for any app** — it has sections for making an app, making an agent, an agent's identity, visiting an app and checking a token. What only Onty uses is marked as Onty's, and its sign-in has a section of its own.

**The stand-in for tests** — `createStandIn` makes apps of your own and independent agents too. Its setting `agentsAndApps: false` is an account without the plan.

## 0.10.0

**An app's developer decides where its key is kept** — `createApp` takes `key: 'file'` or `key: 'chip'`. Without it the key is in a file, on every computer, and the key helper is not started. With `'chip'`, a chip that cannot be used is refused with `chip_not_available`, and no app is made. The choice is kept with the app. `renewApp(id, { key })` moves the key to the other place and leaves the app the same; without `key` it stays where it is. `rekeyApp` takes `key` too. `createApp` again with the other choice is refused with `key_in_other_place`. An app that an earlier version put in the chip stays there until its developer asks for a file. The command `asyx` takes the same choice, `--key`, from asyx 0.21.0 on.

**A key in a newer form is said plainly** — an app whose folder says a form of its key that this package does not know is refused with `module_too_old`, before anything is asked or written: upgrade the package.

**`newKeysForApps` moves no key** — its option `intoChip` is gone. A new key goes to the place its developer chose, and a key that works is left as it is.

**A removed agent is no longer listed as made** — when `removeApp` has removed an app, the folders of its agents on this computer move to
`~/.asyx/old/agents/<agentId>/`, and `listAgents` and `asyx agent list` no longer show them. The same happens to one agent when Asyx answers its
token, `renewAgent` or `rekeyAgent` with `agent_removed` or `app_removed`. Each later `getToken`, `renewAgent` or `rekeyAgent` for that agent is refused
with the same `reason` at once, without asking Asyx. Nothing is deleted: `removed.json` in the folder says the reason and the time. When a folder cannot be
moved, `removeApp` throws `agents_not_moved`; call it again. An agent made before its app has no app in its file here: its folder stays until Asyx next answers
one of those three calls with one of the two reasons.

## 0.9.0

**A permanent name for every agent** — Asyx names each agent when it is made, for example `asyx-agt-329D-0A948F08E4CA`: `asyx-agt-`, the
first 4 characters of its computer's id after `cli_` and the 12 characters of its own id after `agent_`. The name is unique across all of
Asyx, never changes and is never given to another agent. Agents made before get one too.

**A slug, the owner's short name for an agent** — `createAgent({ slug })` gives it, in place of `name`, which `createAgent` no longer uses; in
the command it is `--slug` in place of `--name`. A slug is optional and unique in the account. One of another form is refused with
`bad_slug`, and one that another agent has with `slug_taken`.

**Another slug** — `renameAgent(id, { slug })` sets or changes the slug of an agent of this computer, and `slug: null` clears it, as
`asyx agent rename` does. The id and the name stay.

**A slug or a name wherever an id is taken** — `findAgent(idOrSlugOrName)` gives the id of the agent that has a slug or a name now, for the
calls that take an id; the `asyx agent` commands use it, so they take all three. `currentAgents()` gives the agents of this computer with the
name and slug Asyx has now. When Asyx cannot be reached, both answer from the values kept on this computer and say `stale: true`.

**The name and slug in the token answer** — `getToken` also gives the agent's `name` and `slug`, as Asyx had them when it gave the token;
`slug` is null when the agent has none.

## 0.8.0

**An app's key in a Mac's chip** — on a Mac with a Secure Enclave, `createApp` with `acceptsAgents` makes the app's key in that chip through asyx's key helper, and every call made as the app, `askAsApp`, `startSignIn` and `exchangeSignInCode`, signs through the helper with the same three codes as an agent's key. Where the chip is missing or fails, the key is made in a file as before. `rekeyApp` gives an app whose key is lost a new key in the chip under the same id, and refuses with `key_run_setup` on a Mac restored or moved from another one. `newKeysForApps()` gives each app of this computer whose key does not work here a new key under the same id, and with `intoChip` moves an app whose key is in a file to the chip; old keys go to `~/.asyx/old/app-keys/<appId>/`.

**Agents' keys in a Mac's chip** — on a Mac with a Secure Enclave, `createAgent` makes the agent's key in that chip through asyx's key helper, which the package starts as a child and talks to over its input and output; the package holds no chip code. An agent whose key is in a file moves to the chip at its next `renewAgent`, under the same id; its old key file is moved to `~/.asyx/old/agent-keys/<agentId>/`. Where the chip is missing or fails, the key is made in a file as before. A key that does not work gives one of three codes, `key_try_again`, `key_run_setup` (also when the helper answers `app_not_here`) or `key_reinstall_asyx` (the helper is missing, does not start or is too old); the package never makes a new key or identity by itself. `newKeysForAgents()` gives each agent of this computer whose key does not work here a new key under the same id, for `asyx setup` on a Mac restored or moved to another. With `ASYX_KEYS=file` the helper is never started and every key is in a file.

**The Computer's key in a Mac's chip** — a Computer whose key `asyx setup` made in its Mac's Secure Enclave connects through asyx's key helper, for every question and for the broker; no code of the package reads that key. `computerStatus()` names `key_storage`, `enclave` or `file`, a field only added. A key that does not work gives one of three errors, `key_try_again`, `key_run_setup` or `key_reinstall_asyx`; the package never makes a new key. With `ASYX_KEYS=file` the helper is never started. The package now uses `@asyx/mqtt-broker-aws` 0.3.0.

**Key handling in one module** — every read, write and move of a key file, every new key, every signature and every hand-over of a
key to TLS moved into one module of the package. Nothing changes for you: the same calls take and give the same values, and the
same files are kept in the same places with the same permissions. The package now uses `@asyx/mqtt-broker-aws` 0.2.0, which takes
its TLS from the package and reads no key itself.

**The approval link when Agents are off** — on a Computer whose Agents are off, `createApp` no longer stops with `agents_off`:
it ends with `not_confirmed` and gives the `link` and `code` of Asyx's approval page. Once the person approves there, the same
call makes the app.

**The Onty hint in computerStatus** — `computerStatus` gives `ontyHint`, a sentence on how to install Onty, when your plan includes Onty and its place on your Account is free.

**An account without a plan, with its kind** — Asyx may answer a refusal with the code `no_plan`, and any refusal for a missing plan may name the `kind` of plan (`onty`). `no_plan` gives the same error as `no_onty_plan` does: `code` `no_plan`, Asyx's words as they came, and `reason` and `asyxCode` as Asyx said them. The kind is `planKind` on the error (`kind` stays the reason of a refused ticket). Nothing else changes.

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
