# Asyx CLI

**Turn `localhost:3000` into `https://yourname.tunnel.asyx.ai` in one command.**

Coding assistants—Cursor, Claude Code, Copilot, Windsurf, and others—build apps that run on your machine. Stakeholders cannot see that work until you share a public URL. Asyx closes that gap: install the CLI, enroll once, then tunnel whatever port your dev server uses.

> **Free account** — [asyx.ai/register](https://www.asyx.ai/register) (email + magic link; no invite code).

**Full documentation:** https://www.asyx.ai/docs

---

## Publish what your agent built

```text
Agent writes code → dev server starts → asyx tunnel → share HTTPS link
```

| Step | Who | What to do |
| --- | --- | --- |
| Account + enroll | **You** (once per machine) | `asyx setup` after [registering](https://www.asyx.ai/register) |
| Build / edit code | **Agent** | Implements the feature locally |
| Start dev server | **Agent or you** | `npm run dev`, `vite`, `flask run`, etc. |
| Open public URL | **Agent or you** (terminal) | `asyx tunnel --http --port <port> --to <your hostname>` |
| Share the link | **You** | PR comment, Slack, email, client review |

Enrollment is human-gated (browser verification) so prompts alone cannot open tunnels from an unbound machine. After `asyx setup`, your agent only needs the port and one tunnel command.

### 60-second path to a public link

```bash
npm install -g asyx          # 1. install (Node 18.17+)
asyx setup                   # 2. enroll once — approve in the browser; it prints your hostname
npm run dev                  # 3. start your app (note the port, often 3000 or 5173)
asyx tunnel --http --port 3000 --to yourname.tunnel.asyx.ai   # 4. second terminal
```

Share `https://yourname.tunnel.asyx.ai`. Press `Ctrl+C` in the tunnel terminal when the demo ends. (`--to` names the address the tunnel serves; leave it out and the tunnel serves this device's default address, the one `asyx setup` printed. The console shows each address's ready-made commands.)

Works with React, Next.js, Vite, Flask, FastAPI, Express, static sites, local LLM UIs—anything speaking HTTP on localhost.

Prefer no global install?

```bash
npx asyx@latest tunnel --http --port 3000 --to yourname.tunnel.asyx.ai
```

### Copy-paste for your agent

Add this to a Cursor rule, Claude project, or task prompt:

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

### Example Cursor prompt

```text
Implement the settings page, run the dev server on port 3000, then run
asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai
and give me the public demo URL. I already ran asyx setup on this machine.
```

**Can the agent run the tunnel itself?** Yes—if your IDE grants terminal access and `asyx` is installed. Many teams run the tunnel command themselves for visibility.

**More guides:** [AI agents](https://www.asyx.ai/docs/ai-agents) · [Cursor + Asyx](https://www.asyx.ai/docs/cursor-asyx) · [Agent checklist](https://www.asyx.ai/docs/ai-agent-checklist) · [Publish in 60 seconds](https://www.asyx.ai/docs/publish-local-project)

---

## Install & update

```bash
npm install -g asyx          # install
npm update   -g asyx          # upgrade
npm uninstall -g asyx         # remove
```

Node.js **18.17+** recommended.

---

## One-time device setup

```bash
asyx setup
```

- Prints an approval link and a short code, and opens your browser. Sign in, check the code matches your terminal, and press **Approve**. Only approve a setup you started yourself—never a link someone sent you.
- The terminal never asks questions; it waits up to 10 minutes for the approval, then reports the device's hostname.
- Provisions a device certificate and client ID under `~/.asyx/certs/<clientId>/`. The private key never leaves the machine.
- Hardware fingerprint is hashed locally; raw attributes never leave the device.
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

### For agents and scripts: `--json` and exit codes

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

If the connection of a TCP or UDP tunnel drops (network loss, Asyx server maintenance, or Asyx moving your tunnel to another server), the CLI reconnects on its own and keeps the same hostname and public port. Visitor connections that were open at the moment of the drop end; new ones work as soon as the tunnel is back, usually within seconds. If the service closes the tunnel's lease while the CLI is still running (for example after the computer slept through it), the tunnel reopens on the same hostname and port by itself and says so. The CLI ends if another tunnel took the address over with `--replace`, if reopening is refused, or if it cannot reconnect for 15 minutes.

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

- **Restarting is fine.** When a tunnel stops (it tells the service) or crashes, the address is free again within a second. If you restart faster than that on the same computer, the CLI waits up to 15 seconds for the old tunnel to close.
- **`--replace`** takes over on purpose (for example when you move a service to another computer). The old tunnel is told who replaced it, stops, and does not reconnect.
- **`--wait`** keeps trying every 30 seconds instead of exiting, for scripts that should start as soon as the address is free.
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
asyx --version
asyx setup [--hostname <name> | --random | --address <name>] [--json]
asyx name check <name> [--json]
asyx name add <name> [--json]
asyx port release --tcp <port> | --udp <port> [--json]
asyx tunnel --http --port <n> --to <hostname> [--secgroup <slug>]
asyx tunnel --tcp --port <n> --to <hostname> [--name <alias>] [--external-port <p>]
asyx tunnel --udp --port <n> --to <hostname> [--external-port <p>]
asyx tunnel --minecraft --to <hostname> [--port <n>] [--name <alias>]
# any tunnel: --replace  --wait  --json   (without --to: this device's default address)
```

---

## What's new in 0.13.0

**Each tunnel says what it shares** — when a tunnel opens, the CLI says that only the port you named is shared and no other port on your computer goes through the tunnel, and who can reach it: anyone with the link, only the members of your QuickPass group, or, for TCP and UDP, anyone with the address and port, so make sure your service asks for a login.

**Relays are always checked** — the CLI connects only to genuine Asyx relays and always checks their certificates. If a relay is refused, the CLI says so in plain words; if the tunnel stops, start it again.

**Your settings folder is private** — on macOS and Linux, every command keeps the `~/.asyx` folder and the files in it readable only by your user.

**Clean installs** — a fresh `npm install -g asyx` reports no audit warnings.

## What's new in 0.12.0

**Small requests are no longer held behind a large download** — while one visitor downloads a large response through an HTTP tunnel, other requests on the same tunnel keep being answered instead of waiting for the whole download to finish. Large downloads keep their speed. Earlier versions keep the old behaviour, so update to get this.

## What's new in 0.11.4

**Tunnels keep renewing through a relay restart** — if the relay restarts at the moment an HTTP tunnel renews its token, the tunnel reconnects with the new token as soon as the relay is back and keeps renewing. Before, such a tunnel could stop renewing and drop when its token ran out.

**Coming back after a closed lease is more robust** — an HTTP tunnel whose lease was closed reopens even when the relay is briefly unreachable at that moment, and TCP and UDP tunnels end the old relay connection as they move to the new lease.

**Plan refusals in words** — if your account has no tunnel plan, or your plan does not include this kind of tunnel, the CLI says so and stops. When all the addresses your plan allows are in use, the message names your plan.

**Renewals stay with their tunnel** — each HTTP tunnel's renewals name the tunnel they belong to, so several tunnels on one computer each keep their own lease.

**The live address in JSON** — with `--json`, a live HTTP tunnel prints one JSON line with its public address and local port, for scripts and agents.

## What's new in 0.9.2

**Minecraft records follow a moved port** — when a TCP port moves to another of your addresses (`--to slow.tunnel.asyx.ai --external-port 10000`), its Minecraft record moves too, and the CLI says so: `Minecraft players now find it at slow.tunnel.asyx.ai.` If the new address already has a Minecraft record for another port, that one stays and the CLI tells you.

## What's new in 0.9.1

**The live line names your public address** — an HTTP tunnel now prints `Tunnel live at https://<your address>` and then `Forwarding to http://localhost:<port>`, instead of only the local address.

**Approval opens on the Devices page** — the link `asyx setup` prints now opens asyx.ai/console/devices, where the new computer is approved above your device list. Links printed by older versions still work.

## What's new in 0.9.0

**Pick one of your addresses at setup** — `asyx setup --address <name>` makes one of your account's existing addresses this device's default instead of creating a new one. On a device that is already set up, it changes its default. The approval page also lists your addresses next to "A new address".

**Takeover email** — when `--replace` takes over a running tunnel, the account owner gets an email saying what was taken, when, and from which device and computer to which. The same device taking over a tunnel that was running on another computer is marked as suspicious.

**Devices and addresses in the console** — the console has a Devices page (remove a device, change its default address) and lets you add or delete addresses and release ports. A deleted address loses its DNS records, and its name stays yours for 24 hours.

## What's new in 0.8.0

**Add an address from the terminal** — `asyx name add <name>` adds `<name>.tunnel.asyx.ai` to your account (within your plan, with the same name check as the console). Any of your devices can then serve it with `--to`.

**Release a port** — `asyx port release --tcp <port>` (or `--udp`) gives a port back to your account's block, so another address can use it. A port with a running tunnel is not released.

**Move a port to another address by naming it** — for TCP and UDP the port is the address and the hostname is its label. Opening a port of your block under another of your addresses (`--to slow.tunnel.asyx.ai --external-port 10000`) moves the label when nothing runs on it, and the CLI says so: `Port 10000 moved from fast to slow.` A port used by an app's address stays with the app.

## What's new in 0.7.2

**Refusals always come with words** — if the cloud refuses a tunnel with a reason this version does not know yet, the CLI now shows the explanation the cloud sends instead of only a code. A device whose setup is incomplete is told to run `asyx setup` again (or contact support), and the tunnel stops with exit code 1.

## What's new in 0.7.1

**Stopping a tunnel frees its address at once** — on Ctrl-C (or when a service manager stops it) the tunnel tells the cloud it is stopping, so its address and port are free for the next start right away instead of after the lease runs out. This never delays a stop by more than two seconds.

**A tunnel comes back by itself when its lease was closed** — if the cloud closes a running tunnel's lease (for example after the computer slept through it), the tunnel opens a fresh one on the same address and, for TCP and UDP, the same port, and prints one line saying so. It tries at most three times in ten minutes, never takes an address back from a newer tunnel that replaced it, and says why when reopening is refused.

**Clearer refusals for accounts with several addresses** — when an address is not on your account, your device has no default address, a port belongs to another address, all ports are assigned, or an address is suspended, the CLI says so in words and exits.

## What's new in 0.7.0

**`--to <hostname>`** — every tunnel can name the address it serves, so the console shows a different command for each address and TCP/UDP always use that address's own public port.

**One tunnel of each kind per address, with a clear answer** — a second tunnel of the same kind is refused with where the running one is, since when and what it serves, instead of silently taking the address over. `--replace` takes over on purpose (the old tunnel is told and stops), `--wait` keeps trying, and both refusals exit with code 75. See [One tunnel of each kind per address](#one-tunnel-of-each-kind-per-address).

**HTTP tunnels recover from a dead connection in about two minutes** — an HTTP tunnel now checks its relay connection every 30 seconds, as TCP and UDP tunnels do, and reconnects when the relay stops answering. Before, a connection that died without a close could leave visitors seeing errors for several minutes. `ASYX_TUNNEL_HEARTBEAT_SEC` changes the interval; `0` turns the check off.

**Restarting keeps your TCP/UDP port** — stopping and starting a TCP or UDP tunnel for the same address gives it the same public port again, with or without `--to`. A stopped tunnel's lease is closed promptly, so its address and port are free for the next start.

**Quieter with several tunnels on one computer** — tunnels running side by side no longer print each other's replies as warnings.

Changes since 0.6.1, in short: `--to`, one tunnel of each kind per address (`--replace`, `--wait`, exit code 75, `--json` refusals), the 30-second HTTP connection check, ports kept across restarts, and quieter output. Everything from 0.6.1 below is still included.

## What's new in 0.6.1

**Several devices, each with its own name** — every device on your account gets its own hostname. Pick it with `asyx setup --hostname <name>`, get a generated one with `--random`, or choose it on the approval page, which proposes `<machine>-<account>` and checks names as you type.

**`asyx name check`** — ask whether `<name>.tunnel.asyx.ai` is available, before setup and without signing in. Answers say why a name is not available and suggest alternatives.

**Built for agents** — `asyx setup --json` and `asyx name check --json` print machine-readable output with documented exit codes. The terminal never prompts.

**Safer approval** — nothing is approved until you press **Approve**; the page asks for the short code printed in your terminal and shows which computer and account the device joins.

**Re-running setup keeps your device** — setting up the same machine again keeps its device and hostname instead of creating a new device.

**"Your app isn't answering" instead of silence** — when nothing listens on your port, the HTTP tunnel stays up, tells you in the terminal, and shows visitors a "not reachable" page until your app is back.

**localhost on IPv6** — apps that listen only on `::1` (common with recent Node.js and some dev servers) are reached correctly.

**More reliable with several tunnels running** — tunnels running at the same time, on one machine or several, no longer interfere with each other's token refresh.

**Windows** — tested on Windows 11 (ARM64), including setup and tunnels.

## Earlier: 0.5.9

**TCP and UDP tunnels reconnect on their own** — after a network drop or Asyx server maintenance, TCP and UDP tunnels come back with the same hostname and public port, without rerunning the CLI. Previously they ended and had to be started again. See [Other tunnel types](#other-tunnel-types) for the settings.

**Tunnels follow when Asyx moves them** — Asyx can move your tunnel to another server (to balance load or during maintenance). HTTP, TCP and UDP tunnels reconnect to the new server by themselves; your URL, hostname and ports stay the same.

**HTTP tunnels ride out server restarts** — an HTTP tunnel no longer crashes or waits 30 seconds when its server restarts; it reconnects within seconds. Very large responses that cannot be relayed now fail only that request (502) instead of closing the whole tunnel.

**Clean installs** — every package the CLI loads is now declared, so installs with strict package managers (and nested npm installs) work.

**Clearer help** — `asyx help` / `asyx --help` and `asyx tunnel --help` list the commands and options with examples.

## Earlier in 0.5.x

**DNS outage keeps the tunnel up (0.5.7)** — if the service hostname fails to resolve, the CLI waits and retries instead of exiting.

**Refresh after a control reconnect (0.5.6)** — if the control connection drops and reconnects, the next token refresh keeps the tunnel up instead of exiting.

**Reconnect after a DNS blip (0.5.5)** — if the network drops before the secure control connection is established, the CLI stays up and retries.

**Tunnel-only CLI (0.5.0)** — npm ships the tunnel commands only: `setup` and `tunnel`. Focused on secure localhost exposure (HTTP, TCP, UDP). Docs at https://www.asyx.ai/docs

**Reliable global install (0.5.2)** — `asyx setup` uses Node's built-in Web Crypto. `npm install -g asyx` works on Node 18+ without module-resolution errors.

**Earlier (0.4.0)** — HTTP tunnels auto-switch to streaming transport for large responses (8 MiB+), so big downloads do not hit memory limits.

---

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
| vs ngrok & Cloudflare | https://www.asyx.ai/docs/vs-ngrok-cloudflare |

---

## Agent workflow safety

- **Never** paste device certificates or private keys into chat or git.
- **Do not** tunnel database admin ports without authentication.
- **Stop** the tunnel when the demo ends (`Ctrl+C`).
- Treat the public URL as a temporary preview—not a production deploy.
- Agents **cannot** complete enrollment on their own: `asyx setup` needs a person to approve it in the browser with the code from the terminal. Tunnels open only from a machine that has been set up.

---

## Logging

```bash
ASYX_LOG_LEVEL=debug asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai
```

Levels: `error` | `warn` | `info` | `debug` (default `info`).

---

## Troubleshooting

| Issue | Fix |
| --- | --- |
| `asyx: command not found` | `npm install -g asyx` or `npx asyx@latest` |
| Setup browser did not open | Open the link `asyx setup` printed; it waits up to 10 minutes |
| Approval page says the code does not match | Type the code from the terminal that printed the link (codes change on every `asyx setup`) |
| `asyx setup --hostname` exits with code 3 | The name is taken or reserved; pick one of the suggestions or run `asyx name check` |
| Windows PowerShell: "running scripts is disabled on this system" | Run `asyx.cmd` instead of `asyx` (or use Command Prompt), or allow local scripts once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Tunnel stops right after starting with `jwt_expired_before_refresh` | Your computer's clock is wrong; turn on automatic time and try again |
| Tunnel URL 502 / unreachable | Dev server not running on the same port |
| Link stops while the computer sleeps | Expected—the tunnel serves only while the CLI runs and the machine is awake; when it wakes, the tunnel reconnects (and reopens its lease if needed) on the same address |
| TCP/UDP tunnel ended after an outage | It retries for 15 minutes, then exits; run the same command again (raise `ASYX_TUNNEL_RECONNECT_MAX_MS` for longer outages) |
| External port rejected | `--external-port` must be inside your account's 10-port block; a port in use by a running tunnel, or held by an app's address, is refused with where it is |
| "… is not an address of this account" | Check the `--to` hostname; it must be one of your account's addresses (see the console) |
| "This device is not set up for your account yet" | Run `asyx setup` again on that computer; if it persists, contact support@asyx.ai |
| Windows: secure connection fails at startup | Re-run `asyx setup` to regenerate the device key |

---

## Security

- Device-bound identity per host; hardware fingerprint hashed locally.
- Human approval for every new device, confirmed with a one-time code from your terminal.
- Mutual TLS with a per-device certificate; short-lived signed tunnel tokens.
- Forward-only proxy—your app stays isolated; no direct inbound to your host.
- Report issues: [security@asyx.ai](mailto:security@asyx.ai)

---

## License

[Apache-2.0](./LICENSE)
