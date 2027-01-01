# asyx

**The command line of [asyx.ai](https://www.asyx.ai).** `asyx` gives your computer its own identity, and uses Asyx's services from your terminal or your scripts.

Install it, then set up this computer once and approve it in your browser:

```bash
npm install -g asyx
asyx setup
```

Asyx now knows this computer by its own key and certificate. The key is made on the computer and stays there. From then on:

| To do this | Use |
| --- | --- |
| [Open a tunnel](#open-a-tunnel) to a program on your computer, over HTTP, TCP or UDP | `asyx tunnel` |
| [Get your own names](#addresses-devices-and-names), such as `yourname.tunnel.asyx.ai` | `asyx name add` |
| [Give an AI agent its own identity](#give-your-agent-an-identity) (coming soon) | `asyx agent create` |
| [Create an app that accepts agents](#an-app-that-accepts-agents) (coming soon) | `asyx app create` |
| [Get Asyx Onty](#get-onty), where AI agents build software with you (coming soon) | `asyx get onty` |
| See how this computer stands, and [upgrade](#upgrades) | `asyx status`, `asyx upgrade` |

No Node.js? There is one line for [Mac, Windows or Linux](#install--update).

**Full documentation:** https://www.asyx.ai/docs

---

## Open a tunnel

A tunnel turns `localhost:3000` into an address such as `https://yourname.tunnel.asyx.ai`, so other people can open what runs on your computer. Tunnels work on a [free account](https://www.asyx.ai/register) today.

**1. Install `asyx` and set up this computer.** With Node.js 18.17 or newer, on a Mac, Windows or Linux:

```bash
npm install -g asyx
asyx setup
```

`asyx setup` opens your browser: sign in or open your free account, and approve this computer with the code from the terminal.

- **No Node.js?** One line for [Mac, Windows or Linux](#install--update) does this whole step. Then go on with step 2.
- **PowerShell says that running scripts is disabled?** Type `npm.cmd` and `asyx.cmd` instead of `npm` and `asyx`.

**2. Start your app.** Any program on this computer that you open at `localhost` will do. To try it without one, this serves a small page on port 3000, if you have Node.js:

```bash
node -e "require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('It works'); }).listen(3000, '127.0.0.1')"
```

**3. Open the tunnel,** in a second terminal. Put your app's port in place of `3000`:

```bash
asyx tunnel --http --port 3000
```

It prints your address. Share it, and press `Ctrl+C` to close the tunnel. More: [HTTP tunnels](#http-tunnels-most-common), [TCP, UDP and Minecraft](#other-tunnel-types), [your own names](#addresses-devices-and-names).

---

## Give your agent an identity

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

An Asyx agent identity is an agent's own name and id, its own key, made and kept on your computer, and its own certificate, issued by Asyx. One command creates it:

```bash
npm install -g asyx
asyx setup
asyx agent create --slug my-agent
```

The first two lines are the same as for a tunnel: when they are done, leave them out. If this computer was approved before you had the plan, turn **Agents** on for it on the console's [Computers](https://www.asyx.ai/console/devices) page. The last line prints the agent's name and id. `asyx status` tells you at any time whether this computer is approved and whether agents are on for it.

> **The Onty plan, which includes agents, is coming soon.** To ask for it, sign in and press **Join the waiting list** on the Onty card of your console's [Overview](https://www.asyx.ai/console/overview). It is for Onty and the agents that belong to it.

More: [what each agent gets and needs](#agents-in-detail), [an app that accepts agents](#an-app-that-accepts-agents), [Onty](#get-onty).

---

## Install & update

The line for your system installs `asyx` with its own Node.js and has this computer approved. On a Mac it does that on a page in your browser, on Windows and Linux in the terminal.

### On a Mac with an M1 chip or higher

Needs macOS 13.5 or newer.

```bash
/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /bin/bash
```

It opens a page in your browser that gets `asyx`, has the computer approved and shows a first page at your address. The page is on your own computer, at `127.0.0.1`, and only for you. Keep the terminal open until it says that Asyx Tunnel is ready; Ctrl-C ends it, and the same line goes on where it stopped. Over SSH and without a terminal, everything happens in the terminal and `asyx setup` runs there.

| To do this | Put after the line |
| --- | --- |
| Take the stable channel | ` -s stable` |
| Then get Onty, with a plan that includes it | ` -s onty` |
| Do everything in the terminal, with no page | ` -s terminal` |

To read the script first: `/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /usr/bin/less`

### On Windows 10 or 11

Needs Windows 10 (version 1803 or newer) or Windows 11, x64 or arm64.

In PowerShell:

```powershell
irm https://www.asyx.ai/install/asyx.ps1 | iex
```

In Command Prompt:

```bat
curl -fsSL https://www.asyx.ai/install/asyx.cmd -o install.cmd && install.cmd && del install.cmd
```

Not sure which one you have? In PowerShell, the line you type on starts with `PS`. If the installer prints a line to paste at the end, paste it and open a new terminal window: then Windows finds `asyx`.

### On Linux, and on WSL

Needs glibc 2.28 or newer, on x64 or arm64.

```bash
curl -fsSL https://www.asyx.ai/install/asyx.sh | bash
```

If it prints a line to paste at the end, paste it: then your shell finds `asyx`. For the stable channel, put ` -s stable` after the line.

### On a Mac, Windows or Linux, with npm

Needs Node.js 18.17 or newer.

```bash
npm install -g asyx
```

Then run `asyx setup`. To remove it: `npm uninstall -g asyx`.

### Upgrades

Installed with the line for your system or with npm, `asyx` upgrades by itself: when you start it, at most once a day, a separate process looks for a newer release signed by Asyx, and the next start uses it. A tunnel that is running keeps its version. With npm it runs npm's own `npm install -g asyx@<version>`.

```bash
asyx upgrade                  # now; or a version, stable or latest; --dry-run only says what it would do
asyx upgrade --back           # the version before (not with npm)
asyx upgrade --auto off       # not by itself any more; --auto on turns it on again
```

`asyx status` shows the version, how it was installed, the channel and whether `asyx` upgrades by itself, with the reason when it does not. For images and company machines: `ASYX_AUTO_UPGRADE=off` stops the upgrade by itself, and `ASYX_NO_UPGRADES=1` blocks every upgrade.

### Remove asyx

Stop your tunnels first, then:

```bash
asyx uninstall                      # says what it removes, and asks before it does
asyx uninstall --yes                # answers the first question; ~/.asyx and its keys have their own
asyx uninstall --yes --remove-keys  # asks nothing and removes ~/.asyx too: the keys of this Computer, its apps, Onty and its agents
```

On a Mac and on Linux it removes what the one line installed: `~/.asyx-runtime` and `~/.local/bin/asyx`. An `asyx` installed with npm is removed by npm: `asyx uninstall` prints the line, and offers to remove `~/.asyx`. On Windows a program that runs cannot remove itself, so `asyx uninstall` prints the line that removes `%LOCALAPPDATA%\asyx-runtime` and `%USERPROFILE%\.local\bin\asyx.cmd`. If a Mac or a Linux computer stops in the middle and `asyx` no longer starts, `rm -rf ~/.asyx-runtime ~/.local/bin/asyx` removes the rest. Onty stays, and so does the line that puts `~/.local/bin` on your path. The Computer stays approved until you remove it on the [Computers page](https://www.asyx.ai/console/devices) of the console. For scripts, `--json` answers with one line: what was removed, what was kept and what was already gone.

---

## One-time device setup

```bash
asyx setup
```

- Prints an approval link and a short code, and opens your browser. Sign in, type the code from your terminal, and press **Approve computer**. Only approve a setup you started yourself—never a link someone sent you.
- The terminal does not ask for the approval; it waits up to 10 minutes for it, then reports the device's hostname. The one question it may ask comes before the link, and only while tunnels of this computer are open: it names them and asks whether to go on, since they stop while the key changes. `--yes` answers it; with `--json` or no terminal it stops instead (exit 1, `tunnels_open`).
- Provisions a device certificate and client ID under `~/.asyx/certs/<clientId>/`. The private key never leaves the machine; on a Mac, see [Where the computer's key is kept](#where-the-computers-key-is-kept).
- The computer is known by its certificate and key alone; asyx reads nothing about its hardware. The computer's name is sent, so that you can recognise it in the console.
- Running `asyx setup` again on the same machine keeps the same device and hostname (it renews the certificate).
- Run `asyx setup` on each host you want to trust—certificates are single-device.

### Where the computer's key is kept

- **On a Mac with a Secure Enclave,** `asyx setup` makes the computer's key in that chip. The key cannot be read or copied out of the Mac: `~/.asyx/certs/<clientId>/` keeps only a reference to it, `enclave-key.ref`, beside the certificate, readable by you only. Every connection made with it, tunnels and the making of agents and apps, goes through `asyx-keys`, the small helper that ships with asyx.
- **On Windows 10 and 11,** `asyx setup` makes the computer's key in the computer's own chip, its TPM 2.0. It needs no administrator rights, and Windows asks nothing. The files are in the same places as on a Mac, in `%USERPROFILE%\.asyx\certs\<clientId>\`: `enclave-key.ref` holds the key locked by that chip, so it opens on no other computer, and Windows refuses to export the key. Only you, administrators and Windows itself can read the file.
- **A computer set up before** keeps its id, its agents, apps and addresses. Until it is done, asyx prints once per command `Run asyx setup once to protect this Mac's keys.` (on Windows, `this computer's keys`; never with `--json`, never while a tunnel is open). After the new key has connected, the old key file is moved to `~/.asyx/old/computer/`; nothing is deleted.
- **Where the chip is missing or fails,** the key is made in a file as before, setup says so in one line, and the next `asyx setup` tries the chip again. That is also how it is on a Windows computer without a TPM 2.0 that Windows can use, like some virtual machines. Linux keeps its keys in files. The key of an app with an address stays in a file, and that of [an app that accepts agents](#an-app-that-accepts-agents) is where its developer chose.
- **Agents' keys** are kept the same way: on a Mac with a Secure Enclave, `asyx agent create` makes the agent's key in the chip, and `~/.asyx/agents/<agentId>/` keeps its reference, `enclave-key.ref`, beside its certificate, readable by you only. both agent libraries, `@asyx/agent` and its Go counterpart, reach these keys only through the same helper, which they start themselves. An agent made before moves to the chip at its next renewal, under the same id; its old key file is moved to `~/.asyx/old/agent-keys/<agentId>/`, and nothing is deleted. Where the chip is missing or fails, the agent's key is made in a file, and the next renewal or `asyx setup` tries the chip again. On Windows agents' keys are in the computer's chip in the same way. On a Mac whose keys do not work, for example one restored or moved to another Mac, one `asyx setup` with one approval gives the computer and its agents new keys under the same ids.
- **When a Windows computer's chip no longer opens its keys,** asyx answers `key_run_setup`. This happens when the TPM was cleared, when Windows was reset or installed again, sometimes after an update of the chip's own firmware, and when the `.asyx` folder was copied to another computer. One `asyx setup` with one approval gives the computer and its agents new keys under the same ids.
- **`asyx status`** says `Keys: in this Mac's Secure Enclave` (on Windows, `Keys: in this computer's chip (TPM)`) or `Keys: in files`, and names where each agent's key is; every `--json` answer that makes or gives a key (`asyx setup`, `asyx status`, `asyx agent create`, `asyx app create`, renew and rekey) carries `key_storage`: `enclave` or `file`.
- **When a key does not work,** asyx says which of three it is and makes no new key by itself: `key_try_again` (the chip does not answer now: try again), `key_run_setup` (run `asyx setup`), `key_reinstall_asyx` (the key helper is missing, does not start or is too old: install asyx again).
- **`ASYX_KEYS=file`** keeps every key in a file and never asks the chip; tests and trials use it.

**What it does not stop.** A bad program that runs as the same user on that Mac can ask the chip to sign while it is there. It can use a key on that Mac, but it cannot take it away. For the same reason it does not keep two agents on one Mac apart from each other. Asking for Touch ID at each use would stop it, but then no agent or tunnel could work unattended.

**On Windows the chip does not stop it either.** A program that runs as the same user on that computer can use the keys in its chip while it is there, and a program with administrator rights can too. None of them can take a key away, and agents on one computer are not kept apart from each other.

**Agents on one Mac are not kept apart.** In this first release, a program that runs as the same user on that Mac can ask the key helper to sign with any agent's key kept there, so one agent could use another agent's key while it runs on that Mac. No agent can take any key away. Keeping agents apart is a later step.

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

With `--json`, `asyx setup` prints one JSON object per line on stdout and nothing else. Add `--no-open` when your program shows the link itself: the lines are the same, and `asyx` opens no browser.

```text
{"event":"approval_required","url":"https://www.asyx.ai/console/devices?...","code":"ABC-123","clientId":"cli_…","expiresInSeconds":600}
{"event":"enrolled","clientId":"cli_…","hostname":"orders-api.tunnel.asyx.ai"}
```

When your plan includes Onty and its place is free, the `enrolled` line also carries `ontyHint`, the line setup prints last: how to install Onty on this computer. When the approval page asked whether to install Onty and you ticked it, setup goes on with `asyx get onty`, and its line follows.

The `enrolled` line also names `key_storage`, `enclave` or `file`. On failure the last line is `{"event":"error","error":"<code>",…}` (with `suggestions` when a `--hostname` is not available). `asyx name check --json` prints `{"label","hostname","status","suggestions"}`, where `status` is `available`, `hostname_taken`, `hostname_reserved`, `hostname_cooling_down` or `hostname_invalid`.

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
- `--to` names the address the tunnel serves. Leave it out and the tunnel serves this device's default address, the one `asyx setup` printed. The console shows each address's ready-made commands.
- Prints the address's stable `https://<hostname>.tunnel.asyx.ai` URL (the same on every start, from any of your devices).
- If your app stops answering, the tunnel stays up: the terminal says so, visitors see "This page isn't answering right now", and the terminal tells you when the app is answering again.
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

## Share what your agent built

Coding assistants such as Cursor, Claude Code, Copilot and Windsurf build apps that run on your machine. A tunnel lets others open them: this works on a [free account](https://www.asyx.ai/register) (email + magic link; no invite code).

Start the app, often with `npm run dev`, and note its port, often 3000 or 5173. Then [open a tunnel](#open-a-tunnel) to that port, in a second terminal. Share the address, and press `Ctrl+C` in the tunnel's terminal when the demo ends.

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

## Agents in detail

What each agent gets:

- **Its own name and id.** Asyx makes both and they never change: the name looks like `asyx-agt-329D-0A1B2C3D4E5F`, the id like `agent_0A1B2C3D4E5F`.
- **A slug, if you want one.** Your own short name for the agent, given with `--slug`: 2 to 32 small letters, digits and hyphens, starting with a letter and not with `asyx-`, and used by no other agent of your account. Change it with `asyx agent rename` or in the console, whenever you like. Asyx sees the slug.
- **Its own key.** It is made on this computer and stays there, in `~/.asyx/agents/<id>/`. Asyx receives a certificate request, which carries the public key and never the private one.
- **Its own certificate.** Asyx issues it for that one agent, and it is kept beside the key.
- **An app, when you name one.** Without one it is an independent agent: it belongs to no app, counts in the plan Agents & Apps, and the command says which of the agents of your plan it is. To create an agent for an app such as Onty, add `--app <id>`; `asyx app list` shows the id.

What each command needs:

| Command | What it needs |
| --- | --- |
| `asyx setup` | An Asyx account, and you to approve the computer in the browser |
| `asyx agent create` | An approved computer, **Agents** turned on for it on the console's [Computers](https://www.asyx.ai/console/devices) page, and a plan on the account: Agents & Apps for an independent agent, an Onty plan for an agent of Onty. With the plan, a computer you approve has Agents on from the start while the plan has room, and the page shows the switch |
| `asyx app create --accepts-agents --own` | An approved computer with Agents on, and the plan Agents & Apps |
| `asyx app create --accepts-agents` | The same computer, and an Onty plan with a free place for an Onty |
| `asyx app remove` | Asyx reached at once: it never waits |
| `asyx agent renew`, `asyx app renew` | Agents on for the computer, and the key and certificate in their folder |
| `asyx agent rekey`, `asyx app rekey` | The same as `asyx agent create`, on the computer that created the agent or the app |
| `asyx agent list` | Nothing. It asks Asyx for the agents' current names and slugs; when Asyx cannot be asked it shows those kept on this computer and says that they may be old |
| `asyx agent rename` | Agents on for the computer, and an agent made on it |
| `asyx get onty` | Agents on for the computer, a plan that includes Onty on the account, and Onty's licence accepted on Asyx's approval page |
| `asyx status` | Nothing: on a computer that is not set up, it tells you to run `asyx setup` |

How many agents an account can have depends on its plan. When something is missing, `asyx agent create` says so and creates nothing. Without an Onty plan, `asyx agent create` and `asyx status` say that the plan is missing, where to ask for it (**Join the waiting list**, while it is coming soon) and that tunnels work without it. With the plan and Agents off, they tell you to turn Agents on for the computer on the console's Computers page. If the connection breaks before the answer arrives, run it again with the same name: you get the same agent, not a second one.

**For scripts.** Both commands take `--json` and print one JSON object. In `asyx status --json`, `approved`, `agents` and `ontyPlan` are `"yes"`, `"no"` or `"unknown"`; when `ontyPlan` is `"no"`, `ontyPlanMessage` says where to get the plan. When the plan includes Onty, its place is free and this computer has no Onty, `ontyHint` says how to install it here. `asyx agent create --json` gives the reason of a refusal in `error`, for example `"no_plan"`. `asyx agent create` exits with 0 when the agent is created and 1 when it is not; `asyx status` exits with 0 when it has an answer, also when the answer is no, and 1 when Asyx could not be asked. Both exit with 2 for wrong options.

### A new key and certificate

```bash
asyx agent list                         # the agents on this computer: slug, name, id and the certificate's dates
asyx agent rename my-agent release-notes   # another slug; --clear takes it away
asyx agent renew release-notes          # a new key and certificate for this agent
asyx agent rekey agent_0A1B2C3D4E5F     # the same for an agent whose key file is missing
```

- **Name the agent as you like.** Every command that takes an agent's id also takes its slug or its name. Asyx is asked which agent has it now; when it cannot be asked, the values kept on this computer are used and the command says so.
- **Nothing renews by itself.** Renew when a key may have been copied, for example. The agent keeps its id, its name and the app it belongs to.
- **`renew`** makes the new key on this computer, gets a certificate for it and uses it at once. From then on the certificate before it no longer works. When Asyx refuses, nothing changes. When the command is interrupted, the next `asyx` command for agents finishes it or puts the files back.
- **`rekey`** is for an agent whose key file is missing on this computer. This computer asks, with its own certificate.
- **For an app that accepts agents**, such as Onty, use `asyx app renew <id>` and `asyx app rekey <id>`. Its agents still belong to it.
- `asyx status` shows the dates too, for each agent and each app that accepts agents. With `--json` they are `notBefore` and `notAfter`, in `asyx status --json` under `certificates` when there are any.

### An app that accepts agents

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

An app of your own can accept agents: it gets an identity, any agent can visit it, and it can tell which agent it is. Make it once for each installation of your program, on a computer you have approved:

```bash
asyx app create --ref my-app --accepts-agents --own --name "My app"   # prints the app's name and id
asyx app list                                    # every app on this computer, with whether it has an address and accepts agents
asyx app remove --app app_AAAAAAAAAAAA           # gives the app back to Asyx
```

- **`--ref` is the program's own id for its installation.** Run the command again with the same one and you get the same app, with `"repeated":true`, never a second one. On another computer of your account it is refused, and the answer names the computer that has it.
- **Your program does the rest** with [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) or asyx's Go module: it shows the app's card and checks the token that an agent brings.
- **Its key** is made on this computer and stays there, in `~/.asyx/apps/<id>/`, beside its certificate. Such an app cannot be exported.
- **Its developer decides where the key is kept.** `--key file` keeps it in a file, and so does saying nothing, on every computer. `--key chip` makes it in the Mac's Secure Enclave, or in the chip of a Windows computer, where it cannot be copied out. When the chip cannot be used, the command is refused with `chip_not_available` and no app is made.
  - **Check your program first: `asyx` cannot.** A program with asyx's Go module needs v0.5.0 or later for a key in the chip, and one with `@asyx/agent` needs 0.8.0 or later.
  - **The choice stays with the app.** `asyx app renew`, `asyx app rekey` and `asyx setup` keep every later key in the same place.
  - **To move the key,** run `asyx app renew <id> --key chip`, or `--key file`. The app stays the same, a running program uses the new key at its next call, and when the renewal fails the key it had goes on working. Only when the network is lost just as the new key is first used can the command fail with the new key already in its place: the next command then asks Asyx which key counts and keeps that one. `asyx app create` again with the other choice moves nothing and is refused with `key_in_other_place`.
  - **When the key in the chip no longer works and the chip is not available,** `asyx setup` names the app, and `asyx app rekey <id> --key file` gives it a key in a file.
- **An app of your own** is made with `--own` and a name of your choice, `--name`.
  - It needs the plan Agents & Apps, and Agents on for this computer.
  - No agent belongs to it. `asyx app remove` removes the app alone, and your agents stay as they are.
  - What an app is never changes. The same `--ref` for the other kind of app is refused with `app_other_kind`.
  - One account keeps at most 1,000 such apps and makes at most 100 in an hour. Write to support@asyx.ai if you need more.
- **Onty is one example of such an app.** Without `--own` the command makes an Onty, which Onty does itself when it is installed. It needs an Onty plan, and takes the computer's name when you give none.
- **Agents can belong to Onty.** `asyx agent create --app <id>` creates an agent for it, and `asyx app list` shows the id. Without `--app` the agent is an independent agent and belongs to no app. `--request-id <id>` makes a create sent again give the same agent.
- **No command makes an app with an address accept agents.** `--accepts-agents` always makes an app of its own.
- **`asyx app remove`** is for an app that accepts agents. Asyx marks it removed, with the agents that belong to it, and its ref then makes a new app. The files of its agents on this computer move to `~/.asyx/old/agents/<agentId>/`, and `asyx agent list` no longer shows them; an agent that an earlier Asyx gave to the app stays in the list, marked removed when Asyx can be asked. When Asyx cannot be reached it says so at once and changes nothing. An app with an address is removed in the console.

Each command takes `--json` and prints one line of JSON, in which a refusal has its code in `error`. They exit with 0 when done, also when repeated, 1 when refused and 2 for wrong options.

### Get Onty

With a plan that includes Onty, one command downloads Onty from Asyx, checks it and starts Onty's installer:

```bash
asyx get onty                          # the newest version of your channel
asyx get onty --version 1.2.3          # a version you name
asyx get onty --out <folder>           # only download, check and unpack it into <folder>/onty-<version>/ to read
```

- **You accept the licence on Asyx's page.** When Onty's licence is not yet accepted for your account, or its text changed, the command gives no file and shows the link of Asyx's approval page and a code to check there. Accept it there and run the command again. A new version with the same text asks nothing.
- **Asyx signs every file.** The command checks the channel file (when you name no version), the release file and then the archive against Asyx's signatures, and keeps nothing that fails. The archive is kept in `~/.asyx/onty/<version>/`, and is not downloaded again while it matches.
- **Onty's installer takes over.** The command unpacks Onty and starts its installer in your terminal. An install or a move that did not finish is taken back first, by the installer that started it. An Onty that is installed already is upgraded with `onty upgrade`.
- **Onty's own upgrade** runs `asyx get onty --for-upgrade [--version <v>] --json`: the same checks, unpacked into `~/.onty/releases/<version>/`, nothing started.
- **Every refusal** is one sentence and a fixed code; with `--json` one line of JSON. The installer's refusals and failures come as `install_refused`, `install_failed`, `install_not_taken_back` and `install_fault`, with the installer's own code and its log.

With `--json` it prints one JSON line: `ok`, `version` and the installer's `status` and `message`, or the reason of a refusal in `error` with its `message`. When the licence is not yet accepted, `error` is `"licence_not_accepted"` and `link` and `code` name the approval page. It exits with 0 when Onty is installed (or unpacked), 1 when it is not and 2 for wrong options.

With `--json --wait` it does not end when an approval is needed. It prints a line with the link and the code, opens no browser, waits, and goes on after the approval. Each step is a line of its own, and so is each part of the download, at most four a second. The last line has `"line":"answer"`. When the program that started it ends or sends an interrupt, it stops, and the same command goes on later.

On a Mac with Apple silicon, the install command does it all with the word `onty`: `/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /bin/bash -s onty`. It opens a page in your browser that leads you from there to your first project: it looks at your Mac, gets Claude Code and git when they are missing, has this Mac and Onty approved with one code, gets Onty and opens it. With ` -s onty terminal`, over SSH or without a terminal, the same happens in the terminal. There, before it writes anything, it checks that Claude Code is installed and signed in, the free disk space for asyx and Onty, and the clock, and says what to do about anything missing in one sentence ending with a fixed code. Without git it says how to get Apple's tools and goes on. Then it installs `asyx`, runs `asyx setup --onty` and, once the computer is approved, `asyx get onty`. Run again after a stop, it keeps what is done and does the rest.

**From your own code.** The library [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) creates agents and apps that accept them from Node.js, sends an agent to an app, and checks who comes to yours.

---

## Command quick reference

```bash
asyx help                     # commands; asyx tunnel --help for tunnel options
asyx setup [--hostname <name> | --random | --address <name>] [--yes] [--json] [--no-open]
asyx agent create [--slug <slug>] [--app <id>] [--request-id <id>] [--json]
asyx agent list [--json]
asyx agent rename <id|slug|name> (<slug> | --clear) [--json]   # your own short name for it
asyx agent renew <id|slug|name> [--json]                  # a new key and certificate
asyx agent rekey <id|slug|name> [--json]                  # when its key file is missing
asyx app create --ref <id> --accepts-agents [--name <name>] [--key file|chip] [--json]   # an app that accepts agents, such as Onty
asyx app create --ref <id> --accepts-agents --own --name <name> [--key file|chip] [--json]   # an app of your own that accepts agents
asyx app remove --app <id> [--json]
asyx app renew <id> [--key file|chip] [--json]
asyx app rekey <id> [--key file|chip] [--json]
asyx get onty [--version <v>] [--json [--wait]]           # download, check, and start Onty's installer; --wait: say each step
asyx get onty --for-upgrade [--version <v>] [--json]      # for Onty's upgrade: unpack only
asyx get onty --out <folder> [--version <v>] [--json]     # unpack into <folder> to read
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

## What's new in 0.24.0

- On a Mac with Apple silicon, the install line opens a page in your browser that leads you through the setup. With ` -s terminal` after the line, over SSH, on Linux and on Windows, everything stays in the terminal.
- With ` -s onty` after the line, the same page leads on to Onty and your first project.
- The install line for a Mac also works in a Terminal that does not find `curl`.
- A program can lead a person through the setup: `asyx setup --json --no-open` and `asyx get onty --json --wait`.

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
| `asyx: command not found`, or Windows does not recognize `asyx` | After the line for your system: paste the line it printed at the end, and open a new terminal window. Otherwise `npm install -g asyx` or `npx asyx@latest` |
| Setup browser did not open | Open the link `asyx setup` printed; it waits up to 10 minutes |
| Approval page says the code does not match | Type the code from the terminal that printed the link (codes change on every `asyx setup`) |
| `asyx setup --hostname` exits with code 3 | The name is taken or reserved; pick one of the suggestions or run `asyx name check` |
| "Agents are off for this computer" | Turn **Agents** on for it on the console's [Computers](https://www.asyx.ai/console/devices) page |
| "Agents are not enabled for your account" | The account has no Onty plan, the plan for Onty and its agents. It is coming soon: press **Join the waiting list** on the Onty card of your console's [Overview](https://www.asyx.ai/console/overview). Tunnels work without it |
| "Onty's key is missing on this computer", or "This app's key is missing on this computer" | The files in `~/.asyx/apps/` are gone. For an app of your own, run `asyx app rekey <id>`: it gives the app a new key. For Onty, remove that Onty under Apps in the Asyx console and run `asyx app create --accepts-agents` again with the same `--ref`; removing it also removes its agents |
| "This is an independent agent and belongs to no app." | A token is for one app. Your program names the app and its address: `visitApp` of [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) does it. To have an agent that belongs to an app such as Onty, create one with `asyx agent create --app <id>` |
| Windows PowerShell: "running scripts is disabled on this system" | Run `asyx.cmd` instead of `asyx` (or use Command Prompt), or allow local scripts once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| "This computer's clock is off by about … hours", or "… is wrong" (in older versions: `jwt_expired_before_refresh`) | Set the computer's date and time, or turn on automatic time, and run the command again |
| Tunnel URL 502 / unreachable | Dev server not running on the same port |
| Link stops while the computer sleeps | Expected—the tunnel serves only while the CLI runs and the machine is awake; when it wakes, the tunnel reconnects (and reopens its lease if needed) on the same address |
| TCP/UDP tunnel ended after an outage | It retries for 15 minutes, then exits; run the same command again (raise `ASYX_TUNNEL_RECONNECT_MAX_MS` for longer outages) |
| External port rejected | `--external-port` must be inside your account's 10-port block; a port in use by a running tunnel, or held by an app's address, is refused with where it is |
| "… is not an address of this account" | Check the `--to` hostname; it must be one of your account's addresses (see the console) |
| "This device is not set up for your account yet" | Run `asyx setup` again on that computer; if it persists, contact support@asyx.ai |
| "The Mac's chip does not answer now: try again.", on Windows "This computer's chip does not answer now: try again." (`key_try_again`) | Run the command again |
| "This key does not work on this Mac: run asyx setup.", on Windows "This key does not work on this computer: run asyx setup." (`key_run_setup`) | Run `asyx setup`; it keeps the computer's id, agents, apps and addresses |
| "The asyx key helper is missing, does not start or is too old: install asyx again." (`key_reinstall_asyx`) | Install asyx again the way you installed it; the keys stay where they are |
| Windows: secure connection fails at startup | Run `asyx setup` again: it puts the computer's key in the form Windows needs and renews the certificate |

---

## Security

- An identity for each computer, app and agent, each with its own key and certificate, which alone say who it is.
- Human approval for every new device, confirmed with a one-time code from your terminal.
- Mutual TLS with a per-device certificate; short-lived signed tunnel tokens.
- Forward-only proxy—your app stays isolated; no direct inbound to your host.
- Report issues: [security@asyx.ai](mailto:security@asyx.ai)

---

## License

[Apache-2.0](./LICENSE)
