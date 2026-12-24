# Asyx CLI

**Give an AI agent its own Asyx identity, and share what it builds through a tunnel.**

An Asyx agent identity is an agent's own name and id, its own key, made and kept on your computer, and its own certificate, issued by Asyx. One command creates it. When the agent has built something worth showing, one more command gives it a public address.

**Full documentation:** https://www.asyx.ai/docs

---

## Give your agent an identity

```bash
npm install -g asyx                  # 1. install (Node.js 18.17+)
asyx setup                           # 2. set up this computer: you approve it in the browser
asyx agent create --name "Agent 1"   # 3. create the agent: prints its name and id
asyx status                          # any time: is this computer approved, and are agents on for it?
```

> **The Onty plan, which includes agents, is coming soon.** To ask for it, sign in and press **Join the waiting list** on the Onty card of your console's [Overview](https://www.asyx.ai/console/overview). `asyx agent create` works today for accounts that have the plan.
>
> **Tunnels work on a free account today:** [register](https://www.asyx.ai/register) with your email, then [share what your agent built](#share-what-your-agent-built).

What each agent gets:

- **Its own name and id.** You choose the name with `--name`; the id looks like `agent_0A1B2C3D4E5F`.
- **Its own key.** It is made on this computer and stays there, in `~/.asyx/agents/<id>/`. Asyx receives a certificate request, which carries the public key and never the private one.
- **Its own certificate.** Asyx issues it for that one agent, and it is kept beside the key.

What each command needs:

| Command | What it needs |
| --- | --- |
| `asyx setup` | An Asyx account, and you to approve the computer in the browser |
| `asyx agent create` | An approved computer, **Agents** turned on for it on the console's [Computers](https://www.asyx.ai/console/devices) page, and an Onty plan on the account. With the plan, a computer you approve has Agents on from the start while the plan has room, and the page shows the switch |
| `asyx app create --accepts-agents` | The same as `asyx agent create`, and a place for an Onty in the plan |
| `asyx app remove` | Asyx reached at once: it never waits |
| `asyx agent renew`, `asyx app renew` | Agents on for the computer, and the key and certificate in their folder |
| `asyx agent rekey`, `asyx app rekey` | The same as `asyx agent create`, on the computer that created the agent or the app |
| `asyx agent list` | Nothing: it reads the files on this computer, and asks Asyx only to end a renewal that was interrupted |
| `asyx get onty` | Agents on for the computer and a plan that includes Onty on the account, and your acceptance of Onty's licence |
| `asyx status` | Nothing: on a computer that is not set up, it tells you to run `asyx setup` |

How many agents an account can have depends on its plan. When something is missing, `asyx agent create` says so and creates nothing. Without an Onty plan, `asyx agent create` and `asyx status` say that the plan is missing, where to ask for it (**Join the waiting list**, while it is coming soon) and that tunnels work without it. With the plan and Agents off, they tell you to turn Agents on for the computer on the console's Computers page. If the connection breaks before the answer arrives, run it again with the same name: you get the same agent, not a second one.

**For scripts.** Both commands take `--json` and print one JSON object. In `asyx status --json`, `approved`, `agents` and `ontyPlan` are `"yes"`, `"no"` or `"unknown"`; when `ontyPlan` is `"no"`, `ontyPlanMessage` says where to get the plan. `asyx agent create --json` gives the reason of a refusal in `error`, for example `"no_plan"`. `asyx agent create` exits with 0 when the agent is created and 1 when it is not; `asyx status` exits with 0 when it has an answer, also when the answer is no, and 1 when Asyx could not be asked. Both exit with 2 for wrong options.

### A new key and certificate

```bash
asyx agent list                         # the agents on this computer: id, name and the certificate's dates
asyx agent renew agent_0A1B2C3D4E5F     # a new key and certificate for this agent
asyx agent rekey agent_0A1B2C3D4E5F     # the same for an agent whose key file is missing
```

- **Nothing renews by itself.** Renew when a key may have been copied, for example. The agent keeps its id, its name and its Onty.
- **`renew`** makes the new key on this computer, gets a certificate for it and uses it at once. From then on the certificate before it no longer works. When Asyx refuses, nothing changes. When the command is interrupted, the next `asyx` command for agents finishes it or puts the files back.
- **`rekey`** is for an agent whose key file is missing on this computer. This computer asks, with its own certificate.
- **For an app that accepts agents**, such as Onty, use `asyx app renew <id>` and `asyx app rekey <id>`. Its agents still belong to it.
- `asyx status` shows the dates too, for each agent and for Onty. With `--json` they are `notBefore` and `notAfter`, in `asyx status --json` under `certificates` when there are any.

### An app that accepts agents

Onty, which your agents work with, is an app that accepts agents. Onty makes it once for each installation, on a computer you have approved:

```bash
asyx app create --ref my-onty --accepts-agents   # prints the app's name and id
asyx app list                                    # every app on this computer, with whether it has an address and accepts agents
asyx app remove --app app_AAAAAAAAAAAA           # gives the app back to Asyx, with its agents
```

- **`--ref` is the program's own id for its installation.** Run the command again with the same one and you get the same app, with `"repeated":true`, never a second one. On another computer of your account it is refused, and the answer names the computer that has it.
- **Its name** is the computer's name; choose another with `--name`.
- **Its key** is made on this computer and stays there, in `~/.asyx/apps/<id>/`, beside its certificate. Such an app cannot be exported.
- **Your agents belong to it.** The agents already on this computer are tied to it when it is created, and each new one by `asyx agent create`. With more than one such app on the computer, say which one with `--app <id>`. `--request-id <id>` makes a create sent again give the same agent.
- **No command makes an app with an address accept agents.** `--accepts-agents` always makes an app of its own.
- **`asyx app remove`** is for an app that accepts agents. Asyx marks it removed with its agents, and its ref then makes a new app. When Asyx cannot be reached it says so at once and changes nothing. An app with an address is removed in the console.

Each command takes `--json` and prints one line of JSON, in which a refusal has its code in `error`. They exit with 0 when done, also when repeated, 1 when refused and 2 for wrong options.

### Get Onty

With a plan that includes Onty, one command downloads it from Asyx to this computer:

```bash
asyx get onty                     # the newest version, into this folder
asyx get onty --version 1.2.3     # a version you name
asyx get onty --guide             # Onty's install guide, install.md
```

- **You accept the licence.** Before the first download the command shows Onty's licence and you type `yes`. Asyx records the acceptance on your account and asks again only when the text of the licence changes. The guide needs no acceptance.
- **An agent passes your answer on.** An agent or a script gets the text of the licence and its hash. It shows you the text and, after your own yes, runs the command again with `--accept-licence <hash>`. With `--agent <id>` it says which agent asked.
- **Asyx signs every file.** The command checks Asyx's signature, the version and the file itself, and keeps the file only when all of them are right. The signature is kept beside it, in a file that ends with `.sig.json`.
- **`--out <folder>`** says where the file goes. A file of the same name with other content is left as it is.

With `--json` it prints one JSON object: `file`, `signature`, `version`, `sha256` and `newest`, or the reason of a refusal in `error`. When the licence has to be accepted first, `error` is `"licence_needed"` and `licence` has its text and hash. It exits with 0 when the file is there, 1 when it is not and 2 for wrong options.

**From your own code.** The library [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) creates agent identities, and Onty's, from Node.js.

---

## Share what your agent built

Coding assistants such as Cursor, Claude Code, Copilot and Windsurf build apps that run on your machine. A tunnel turns `localhost:3000` into `https://yourname.tunnel.asyx.ai`, so others can open them. This works on a [free account](https://www.asyx.ai/register) (email + magic link; no invite code).

```bash
npm install -g asyx          # 1. install
asyx setup                   # 2. once per machine: approve in the browser; it prints your hostname
npm run dev                  # 3. start your app (note the port, often 3000 or 5173)
asyx tunnel --http --port 3000 --to yourname.tunnel.asyx.ai   # 4. in a second terminal
```

Share `https://yourname.tunnel.asyx.ai`. Press `Ctrl+C` in the tunnel terminal when the demo ends. (`--to` names the address the tunnel serves; leave it out and the tunnel serves this device's default address, the one `asyx setup` printed. The console shows each address's ready-made commands.)

Works with React, Next.js, Vite, Flask, FastAPI, Express, static sites, local LLM UIs: anything speaking HTTP on localhost.

Prefer no global install?

```bash
npx asyx@latest tunnel --http --port 3000 --to yourname.tunnel.asyx.ai
```

### Copy-paste for your agent

After `asyx setup`, your agent needs only the port and one tunnel command, if your IDE gives it a terminal. Add this to a Cursor rule, Claude project, or task prompt:

```text
PUBLISHING CONTRACT — Asyx tunnel

Prerequisites (human completes once per machine):
- asyx CLI installed (npm install -g asyx)
- asyx setup completed (browser enrollment). An agent may start it with
  `asyx setup --json` (add --hostname NAME or --random to pick the name) and
  show the approval link to the human; the human approves with the code shown.

When a local HTTP server is running on PORT:
1. Run: asyx tunnel --http --port PORT --to HOSTNAME
2. Return https://HOSTNAME as "public_demo_url"
3. Do NOT read, print, or commit ~/.asyx/ or any private.pem files
4. Stop tunnel with Ctrl+C when the user says the demo is over

If asyx setup was never run, tell the human to run it before tunneling.
If the tunnel exits with code 75, the address already has a tunnel of
that kind: report it to the human; do not add --replace unless told to.
```

Replace `PORT` with the actual port (e.g. `3000`, `5173`, `8080`) and `HOSTNAME` with your address (e.g. `orders-api.tunnel.asyx.ai`: printed by `asyx setup` and shown in the console).

**More guides:** [AI agents](https://www.asyx.ai/docs/ai-agents) · [Cursor + Asyx](https://www.asyx.ai/docs/cursor-asyx) · [Agent checklist](https://www.asyx.ai/docs/ai-agent-checklist) · [Publish in 60 seconds](https://www.asyx.ai/docs/publish-local-project)

---

## Install & update

On a Mac with Apple silicon and macOS 13.5 or newer, one command brings `asyx` with its own Node and runs `asyx setup`:

```bash
curl -fsSL https://www.asyx.ai/install/asyx.sh | bash                # read it first: ... | less
curl -fsSL https://www.asyx.ai/install/asyx.sh | bash -s stable      # the stable channel
```

On any other computer, or if you prefer npm (Node.js **18.17+**):

```bash
npm install -g asyx           # install
npm uninstall -g asyx         # remove
```

**Upgrades.** Installed either way, `asyx` upgrades by itself: when you start it, at most once a day, a separate process looks for a newer release signed by Asyx, and the next start uses it. A tunnel that is running keeps its version. With npm it runs npm's own `npm install -g asyx@<version>`.

```bash
asyx upgrade                  # now; or a version, stable or latest; --dry-run only says what it would do
asyx upgrade --back           # the version before (installed with the one command)
asyx upgrade --auto off       # not by itself any more; --auto on turns it on again
```

`asyx status` shows the version, how it was installed, the channel and whether `asyx` upgrades by itself, with the reason when it does not. For images and company machines: `ASYX_AUTO_UPGRADE=off` stops the upgrade by itself, and `ASYX_NO_UPGRADES=1` blocks every upgrade.

**Remove asyx.** Stop your tunnels first, then:

```bash
asyx uninstall                      # says what it removes, and asks before it does
asyx uninstall --yes                # answers the first question; ~/.asyx and its keys have their own
asyx uninstall --yes --remove-keys  # asks nothing and removes ~/.asyx too: the keys of this Computer, its apps, Onty and its agents
```

It removes what the one command installed: `~/.asyx-runtime` and `~/.local/bin/asyx`. An `asyx` installed with npm is removed by npm: `asyx uninstall` prints the line, and offers to remove `~/.asyx`. If the computer stops in the middle and `asyx` no longer starts, `rm -rf ~/.asyx-runtime ~/.local/bin/asyx` removes the rest. Onty stays, and so does the line that puts `~/.local/bin` on your path. The Computer stays approved until you remove it on the [Computers page](https://www.asyx.ai/console/devices) of the console. For scripts, `--json` answers with one line: what was removed, what was kept and what was already gone.

---

## One-time device setup

```bash
asyx setup
```

- Prints an approval link and a short code, and opens your browser. Sign in, type the code from your terminal, and press **Approve computer**. Only approve a setup you started yourself—never a link someone sent you.
- The terminal never asks questions; it waits up to 10 minutes for the approval, then reports the device's hostname.
- Provisions a device certificate and client ID under `~/.asyx/certs/<clientId>/`. The private key never leaves the machine.
- Hardware fingerprint is hashed locally; its raw attributes never leave the device. The computer's name is sent, so that you can recognise it in the console.
- Running `asyx setup` again on the same machine keeps the same device and hostname (it renews the certificate).
- Run `asyx setup` on each host you want to trust—certificates are single-device.

### Addresses, devices and names

Hostnames and ports belong to your **account**, not to one computer. Any device you have set up can serve any address of your account: name it with `--to <hostname>`. Without `--to`, a device serves its **default address**, the hostname it got at setup (an app serves only its own address). Your first device uses your account's name; setting up a further device adds an address for it:

```bash
asyx name check orders-api              # is orders-api.tunnel.asyx.ai available? (no setup needed)
asyx setup --hostname orders-api        # enroll this machine with that name
asyx setup --random                     # or a generated name such as quiet-otter-482
asyx setup --address fast               # use one of your addresses as this device's default (also changes it on a device already set up)
asyx setup                              # or choose on the approval page (it proposes <machine>-<account>)
asyx name add orders-api                # add orders-api.tunnel.asyx.ai to your account from a set-up device
```

Names use 3–30 characters: lowercase letters, digits and hyphens, starting and ending with a letter or digit. Some names are reserved. How many devices and addresses an account can have depends on its plan.

### Setup from a script: `--json` and exit codes

With `--json`, `asyx setup` prints one JSON object per line on stdout and nothing else:

```text
{"event":"approval_required","url":"https://www.asyx.ai/console/devices?...","code":"ABC-123","clientId":"cli_…","expiresInSeconds":600}
{"event":"enrolled","clientId":"cli_…","hostname":"orders-api.tunnel.asyx.ai"}
```

On failure the last line is `{"event":"error","error":"<code>",…}` (with `suggestions` when a `--hostname` is not available). `asyx name check --json` prints `{"label","hostname","status","suggestions"}`, where `status` is `available`, `hostname_taken`, `hostname_reserved`, `hostname_cooling_down` or `hostname_invalid`.

| Exit code | `asyx setup` | `asyx name check` |
| --- | --- | --- |
| 0 | Enrolled | Available |
| 1 | Not approved in time, expired, signed out, or another failure | Could not check (network, rate limit) |
| 2 | Invalid options | Invalid usage |
| 3 | The `--hostname` name is not available (nothing was started) | Not available |

---

## HTTP tunnels (most common)

```bash
asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai
```

- Forwards to your app on localhost (loopback only; works whether it listens on IPv4 `127.0.0.1` or IPv6 `::1`).
- Prints the address's stable `https://<hostname>.tunnel.asyx.ai` URL (the same on every start, from any of your devices).
- If your app stops answering, the tunnel stays up: the terminal says so, visitors see a "not reachable" page, and the terminal tells you when the app is answering again.
- TLS and token refresh handled automatically; your app keeps its port.
- If the connection drops (network loss, laptop wake, Asyx server maintenance), the CLI reconnects on its own and the same URL comes back.

### Private demos (QuickPass)

For client-only or team-only previews—not open to the whole internet:

```bash
asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai --secgroup reviewers
```

Guests enroll via QuickPass; the relay enforces membership. See https://www.asyx.ai/docs/quickpass

---

## Other tunnel types

All tunnels are loopback-only. The CLI forwards to your existing listener—it never binds your app port.

**TCP** — databases, SSH, games:

```bash
asyx tunnel --tcp --port 5432 --to orders-api.tunnel.asyx.ai
asyx tunnel --tcp --port 5432 --to orders-api.tunnel.asyx.ai --external-port 10003   # a specific public port
```

**UDP** — games, realtime apps:

```bash
asyx tunnel --udp --port 27015 --to orders-api.tunnel.asyx.ai [--external-port <publicPort>]
```

**Minecraft** — shortcut with SRV record (players use hostname only):

```bash
asyx tunnel --minecraft --to orders-api.tunnel.asyx.ai [--port 25565] [--name <alias>]
```

**Public ports.** Your account has 10 TCP and 10 UDP public ports (its block). For TCP and UDP **the port is the address**: all your hostnames point at the same server, so `fast.tunnel.asyx.ai:10000` and `slow.tunnel.asyx.ai:10000` reach the same tunnel. The hostname a port was last opened under is its **label**:

- An address gets a port of each kind the first time it opens a TCP or UDP tunnel and keeps it: every restart, from any of your devices, uses the same public port.
- `--external-port <p>` opens a specific port of your block under the address you name. If that port is labelled for another of your addresses and nothing is running on it, its label moves and the CLI says so (`Port 10000 moved from fast to slow.`). If a tunnel is running on it, you are told where; add `--replace` to take it over.
- A port used by an app's address stays with the app; release it first to use it elsewhere.
- Labels never move by themselves, and ports are not released automatically: release one with `asyx port release --tcp 10003` (or `--udp`) or in the console, or delete its address. A port with a running tunnel is not released.

After a tunnel opens, the CLI prints the public hostname (and port for TCP/UDP) plus the local target (`tcp://127.0.0.1:<port>` or `udp://127.0.0.1:<port>`).

If the connection of a TCP or UDP tunnel drops (network loss, Asyx server maintenance, or Asyx moving your tunnel to another server), the CLI reconnects on its own and keeps the same hostname and public port. Visitor connections that were open at the moment of the drop end; new ones work as soon as the tunnel is back. If the service closes the tunnel's lease while the CLI is still running (for example after the computer slept through it), the tunnel reopens on the same hostname and port by itself and says so. The CLI ends if another tunnel took the address over with `--replace`, if reopening is refused, or if it cannot reconnect for 15 minutes.

| Variable | Effect |
| --- | --- |
| `ASYX_TUNNEL_RECONNECT=0` | Turn reconnecting off (the tunnel ends on a drop) |
| `ASYX_TUNNEL_RECONNECT_MAX_MS` | Give up after this long without a connection (default 15 minutes) |
| `ASYX_TUNNEL_RECONNECT_MAX_DELAY_MS` | Longest wait between attempts (default 5 seconds) |

### One tunnel of each kind per address

An address runs one HTTP, one TCP and one UDP tunnel at a time. If you start a second tunnel of the same kind for an address that already has a live one — from a second terminal or from another computer — it is refused with the reason, and the running tunnel is not affected:

```text
❌ orders-api.tunnel.asyx.ai already has an HTTP tunnel from this computer since 2:02 PM (serving localhost:3000).
One address runs one HTTP tunnel at a time.
Stop that tunnel first, or add --replace to take over.
```

- **Restarting is fine.** When a tunnel stops or crashes, its address is free for the next start. If you restart faster than that on the same computer, the CLI waits a moment for the old tunnel to close; add `--wait` to keep waiting.
- **`--replace`** takes over on purpose (for example when you move a service to another computer). The old tunnel is told who replaced it, stops, and does not reconnect.
- **`--wait`** keeps trying instead of exiting, for scripts that should start as soon as the address is free.
- **`--json`** prints the refusal as `{"error":"address_in_use","kind","hostname","since","machine","sameComputer","localPort","retryable"}` (and `{"error":"replaced",…}` for a tunnel that was taken over).
- With **`--json`**, a live HTTP tunnel prints `{"event":"live","kind":"http","url":"https://<address>","hostname","localPort"}` instead of the live lines.

A refused tunnel and a replaced tunnel exit with code **75** ("try again later").

**Running a tunnel as a service** (launchd, systemd, a Windows service): add `--wait`. A tunnel started while the address is busy then waits instead of exiting, and if another computer takes the address over with `--replace`, the restarted service waits quietly instead of taking it back — two computers never fight over an address.

```bash
asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai --wait
```

With systemd you can also skip the restart entirely with `RestartPreventExitStatus=75`.

Messages name the other computer by its name; they never contain an IP address.

---

## Command quick reference

```bash
asyx help                     # commands; asyx tunnel --help for tunnel options
asyx setup [--hostname <name> | --random | --address <name>] [--json]
asyx agent create [--name <name>] [--app <id>] [--request-id <id>] [--json]
asyx agent list [--json]
asyx agent renew <id> [--json]                            # a new key and certificate
asyx agent rekey <id> [--json]                            # when its key file is missing
asyx app create --ref <id> --accepts-agents [--name <name>] [--json]   # an app that accepts agents, such as Onty
asyx app remove --app <id> [--json]
asyx app renew <id> [--json]
asyx app rekey <id> [--json]
asyx get onty [--version <v>] [--out <folder>] [--agent <id>] [--accept-licence <hash>] [--json]
asyx get onty --guide [--version <v>] [--out <folder>] [--agent <id>] [--json]
asyx status [--json]
asyx upgrade [<version> | stable | latest] [--back] [--auto on|off] [--dry-run]
asyx uninstall [--yes] [--remove-keys] [--json]
asyx name check <name> [--json]
asyx name add <name> [--json]
asyx port release --tcp <port> | --udp <port> [--json]
asyx app create <name> [--hostname <label> | --random | --address <existing>] [--json]   # an identity for a program
asyx app export <name> --out <path>
asyx app list [--json]
asyx app forget <name>
asyx tunnel --http --port <n> --to <hostname> [--secgroup <slug>]
asyx tunnel --tcp --port <n> --to <hostname> [--name <alias>] [--external-port <p>]
asyx tunnel --udp --port <n> --to <hostname> [--external-port <p>]
asyx tunnel --minecraft --to <hostname> [--port <n>] [--name <alias>]
# any tunnel: --replace  --wait  --json  --app <name>   (without --to: this device's default address)
```

---

## What's new in 0.18.0

- Onty's own identity is an app that accepts agents: `asyx app create --ref <id> --accepts-agents` makes it, and the same ref gives the same app back. `asyx app list`, `asyx app renew <id>`, `asyx app rekey <id>` and `asyx app remove --app <id>` look after it.
- `asyx agent create --app <id> --request-id <id>` makes an agent for an app; the same request id gives the same agent.
- The service commands are gone: Onty's identity is looked after with the app commands above.

Every release: [CHANGELOG.md](./CHANGELOG.md).

## Documentation

| Guide | Link |
| --- | --- |
| Getting started | https://www.asyx.ai/docs/getting-started |
| Publish in 60 seconds | https://www.asyx.ai/docs/publish-local-project |
| AI coding agents | https://www.asyx.ai/docs/ai-agents |
| Cursor + Asyx | https://www.asyx.ai/docs/cursor-asyx |
| Agent checklist | https://www.asyx.ai/docs/ai-agent-checklist |
| Expose localhost | https://www.asyx.ai/docs/expose-localhost |
| QuickPass (guest access) | https://www.asyx.ai/docs/quickpass |

---

## Agent workflow safety

- **Never** paste certificates or private keys, a computer's or an agent's, into chat or git.
- **Do not** tunnel database admin ports without authentication.
- **Stop** the tunnel when the demo ends (`Ctrl+C`).
- Treat the public URL as a temporary preview—not a production deploy.
- Agents **cannot** complete enrollment on their own: `asyx setup` needs a person to approve it in the browser with the code from the terminal. The CLI opens tunnels, and creates agent identities, only on a computer that has been set up.

---

## Logging

```bash
ASYX_LOG_LEVEL=debug asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai
```

Levels: `error` | `warn` | `info` | `debug` (default `warn`).

---

## Troubleshooting

| Issue | Fix |
| --- | --- |
| `asyx: command not found` | `npm install -g asyx` or `npx asyx@latest` |
| Setup browser did not open | Open the link `asyx setup` printed; it waits up to 10 minutes |
| Approval page says the code does not match | Type the code from the terminal that printed the link (codes change on every `asyx setup`) |
| `asyx setup --hostname` exits with code 3 | The name is taken or reserved; pick one of the suggestions or run `asyx name check` |
| "Agents are off for this computer" | Turn **Agents** on for it on the console's [Computers](https://www.asyx.ai/console/devices) page |
| "Agents are not enabled for your account" | The account has no Onty plan, the plan that includes agents. It is coming soon: press **Join the waiting list** on the Onty card of your console's [Overview](https://www.asyx.ai/console/overview). Tunnels work without it |
| "Onty's key is missing on this computer" | The files in `~/.asyx/apps/` are gone. Remove that Onty under Apps in the Asyx console and run `asyx app create --accepts-agents` again with the same `--ref`; removing it also removes its agents |
| "More than one app on this computer accepts agents" | Run `asyx agent create` with `--app <id>`; `asyx app list` shows the ids |
| Windows PowerShell: "running scripts is disabled on this system" | Run `asyx.cmd` instead of `asyx` (or use Command Prompt), or allow local scripts once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Tunnel stops right after starting with `jwt_expired_before_refresh` | Your computer's clock is wrong; turn on automatic time and try again |
| Tunnel URL 502 / unreachable | Dev server not running on the same port |
| Link stops while the computer sleeps | Expected—the tunnel serves only while the CLI runs and the machine is awake; when it wakes, the tunnel reconnects (and reopens its lease if needed) on the same address |
| TCP/UDP tunnel ended after an outage | It retries for 15 minutes, then exits; run the same command again (raise `ASYX_TUNNEL_RECONNECT_MAX_MS` for longer outages) |
| External port rejected | `--external-port` must be inside your account's 10-port block; a port in use by a running tunnel, or held by an app's address, is refused with where it is |
| "… is not an address of this account" | Check the `--to` hostname; it must be one of your account's addresses (see the console) |
| "This device is not set up for your account yet" | Run `asyx setup` again on that computer; if it persists, contact support@asyx.ai |
| Windows: secure connection fails at startup | Run `asyx setup` again: it puts the computer's key in the form Windows needs and renews the certificate |

---

## Security

- An identity for each computer, app and agent, each with its own key and certificate; hardware fingerprint hashed locally.
- Human approval for every new device, confirmed with a one-time code from your terminal.
- Mutual TLS with a per-device certificate; short-lived signed tunnel tokens.
- Forward-only proxy—your app stays isolated; no direct inbound to your host.
- Report issues: [security@asyx.ai](mailto:security@asyx.ai)

---

## License

[Apache-2.0](./LICENSE)
