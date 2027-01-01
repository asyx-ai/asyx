# Changelog of the Asyx CLI

Every release of the `asyx` package, newest first. How to use the CLI: [README](./README.md).

## What's new in 0.24.2

**Claude Code's two safety notes on the install page** — with ` -s onty` after the install line, the page shows them where you sign in to Claude,
or while Onty is fetched when you were signed in already, with a link to Claude's security page.

## What's new in 0.24.1

**The install page helps when your passkey is on another computer or phone** — where the page asks for the approval, **Copy the link** copies the
approval's link. Open it on the computer or phone that has your passkey, and type the code there. The page goes on by itself.

**The way back from Claude's sign-in** — with ` -s onty` after the install line, the page says when to close Claude's tab and come back.

## What's new in 0.24.0

**The install line opens a page on a Mac** — on a Mac with Apple silicon, `/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /bin/bash` now
opens a page in your browser that looks at the computer, gets `asyx`, shows the button and the code for the approval, and puts a first
page at your address. The page is on your own computer and only for you. With ` -s terminal` after the line, over SSH and on Linux,
everything stays in the terminal as before.

**The same page leads to Onty** — with ` -s onty` after the install line, the page also gets Claude Code and git when they are missing, has the Mac
and Onty approved with one code, shows how far Onty's download and its installation are, and opens Onty with the name of your first project. With
` -s onty terminal`, everything stays in the terminal as before.

**A program can lead a person through the setup** — `asyx setup --no-open` opens no browser, so a program that starts `asyx setup --json --no-open` shows the link itself.
`asyx get onty --json --wait` waits for the approval, opens no browser and prints each step as a line of JSON while it happens, with how much
of the download is there. Without the new words nothing changes. The lines are in the manual for developers.

**The install line works in a Terminal that does not find `curl`** — on a Mac the line is now
`/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /bin/bash`, with ` -s onty` after it for Onty. The script then finds the
system's own programs whatever the Terminal's search path is, and changes no file of your shell. The short line goes on working, and on
Linux it stays as it is.

## What's new in 0.23.0

**A wrong clock no longer ends a tunnel** — when your computer's date or time is wrong, tunnels now open, renew and keep working. If a
secure connection is refused because of the clock, `asyx` says so in one line, with how far the clock is off when it can tell.

**The keys of a Windows computer in its own chip** — on Windows 10 and 11 with a TPM 2.0, `asyx setup` makes the computer's key in the computer's chip, and `asyx agent create` makes each agent's key there. A key made there cannot be copied to another computer. It needs no administrator rights, and Windows asks nothing. A Mac and Linux work as before.

- **A computer that is set up already:** run `asyx setup` once. It keeps the computer's id, its agents, apps and addresses; agents move to the chip at their next renewal. Until then asyx prints `Run asyx setup once to protect this computer's keys.`
- **An app that accepts agents** keeps its key where its developer chose; `--key chip` now works on Windows too.
- **Without a chip that Windows can use,** the key is made in a file as before, setup says so in one line, and the next `asyx setup` tries the chip again.
- **After the TPM was cleared, Windows was reset, or some updates of the chip's firmware,** asyx answers `key_run_setup`: run `asyx setup`.

**What it does not stop.** A program that runs as the same user on that computer can use a key in the chip while it is there, but cannot take it away. Agents on one computer are not kept apart from each other.

**`asyx uninstall` on Windows** — it finds the asyx programs that are running and names them before it removes anything.

**Lines that work as printed on Windows** — each command that asyx prints there runs in PowerShell and in Command Prompt, and each folder is named by its whole path. An asyx installed with npm is `asyx.cmd` in PowerShell, unless you allowed scripts there. `asyx status` says `Keys: in this computer's chip (TPM)` or `Keys: in files`. Where asyx may not write its own folder or npm's, it says so instead of trying an upgrade every day.

**Two repairs on Windows** — a home folder with a letter such as ë or ł in its name works as any other: `asyx uninstall --remove-keys` and `asyx app forget` remove
the keys there, and upgrades go through. A command that asked Asyx something ends with asyx's own exit code.

**A friendlier page while your app isn't answering** — when a tunnel is open and the app behind it doesn't answer, visitors now see
"This page isn't answering right now", with a button to try again and a hint for you. The lines `asyx tunnel`
prints name the page the same way.

## What's new in 0.22.1

**The approval page opens by itself** — when `asyx get onty` asks you to approve something, the page now opens in your browser, as it
does with `asyx setup`. The link is still printed, for a computer where no browser opens. A refusal of `asyx app` or `asyx agent` that
gives a link opens it too, when you are at a terminal. With `--json` nothing opens.

**The code is easy to see** — the code that the approval page asks for stands alone on its line.

## What's new in 0.22.0

**Answers that come little by little** — a page that writes its answer piece by piece, such as the chat of an AI model or live
events, now appears for the visitor as your app writes it.

**Uploads of any size** — a visitor can upload a file of any size through a web tunnel. A big upload goes at the tunnel's speed and
is never refused for its size.

**Answers that break off, visitors who leave** — when your app breaks off in the middle of an answer, the visitor sees it at once.
When a visitor leaves, your computer stops sending.

**WebSockets** — your visitors' WebSockets now work through a web tunnel: the live refresh of a dev server such as Vite, chat pages
and live updates. A WebSocket at exactly the path `/agent` can't be reached. With QuickPass, an open WebSocket ends with the
visitor's visit, after about 10 minutes at most; loading the page again opens a new one.

**Longer answer headers** — an answer of your app with headers of up to 32 KB now reaches the visitor; before, more than 16 KB
gave the visitor a 502. Longer headers still do, and `asyx tunnel` now says that this is the reason.

**Agents & Apps is coming soon.** Independent agents and apps of your own need this plan. What Onty uses works as before.

**Independent agents** — `asyx agent create` without `--app` makes an independent agent: it belongs to no app, also on a computer with Onty, and counts in the plan Agents & Apps. The command says so, and says which of the agents of your plan it is, for example number 3 of 100. An independent agent can visit any app that was made with `--own`. `asyx agent create --app <id>` creates an agent for that app, such as Onty, as before. Creating an app changes no agent that is there already, and an agent created before keeps the app it has.

**An app of your own that accepts agents** — `asyx app create --ref <id> --accepts-agents --own --name <name>` makes it. It needs the plan Agents & Apps and Agents on for this computer. `asyx app list` marks it as your own, and with `--json` it carries `"own":true`. Without `--own` the app is Onty's, as before.

- No agent belongs to it, so `asyx app remove` removes the app alone.
- A `--ref` keeps the kind of app it was first used for; for the other kind the command is refused with `app_other_kind`.
- One account keeps at most 1,000 such apps and makes at most 100 in an hour; beyond that the refusal is `too_many_apps`.

**The messages say what is true for your app** — asyx calls Onty "Onty" and an app of your own "app". The codes in `error` are the same, so scripts work as before.

## What's new in 0.21.0

**You decide where the key of your app is kept** — `asyx app create --accepts-agents` takes `--key file` or `--key chip`. Without it the key is in a file, on every computer, also on a Mac with a Secure Enclave. With `--key chip` it is made in the Mac's chip; when the chip cannot be used the command is refused with `chip_not_available`, and no app is made. The choice is kept with the app: `asyx app renew`, `asyx app rekey` and `asyx setup` keep every later key in the same place, and `asyx setup` no longer moves an app's key from a file to the chip.

- **To move the key**, run `asyx app renew <id> --key chip`, or `--key file`. The app stays the same, and a running program uses the new key at its next call. `asyx app create` again with the other choice is refused with `key_in_other_place`.
- **An app that asyx 0.19.0 or 0.20.0 put in the chip stays there** until its developer asks for a file, with `asyx app renew <id> --key file`.
- **`--key` is there from asyx 0.21.0 on.** An older asyx refuses the option, so a program looks at `asyx --version` before it passes it.
- **Check your program before you ask for the chip: asyx cannot.** A program with asyx's Go module needs v0.5.0 or later for a key in the chip.
- **When a key in the chip no longer works and the chip is not available**, `asyx setup` finishes everything else and names the app, and `asyx app rekey <id> --key file` gives it a key in a file.

**Agents of a removed app leave the list** — after `asyx app remove`, `asyx agent list` and `asyx status` no longer show the agents of that app as made. Their files on this computer move to `~/.asyx/old/agents/<agentId>/`; nothing is deleted. `asyx agent renew` and `asyx agent rekey` with the id of such an agent say at once that its app was removed. An agent made before its app stays in the list, marked removed when Asyx can be asked.

## What's new in 0.20.0

**A permanent name for every agent** — Asyx names each agent when it is made, for example `asyx-agt-329D-0A948F08E4CA`: `asyx-agt-`, the first 4 characters of its computer's id after `cli_` and the 12 characters of its own id after `agent_`. The name is unique across all of Asyx, never changes and is never given to another agent. Agents made before get one too.

**A slug, your own short name for an agent** — `asyx agent create --slug <slug>` gives it when the agent is made. `--slug` is there in place of `--name`, which `asyx agent create` no longer takes. A slug is optional: 2 to 32 small letters, digits and hyphens, starting with a letter and not with `asyx-`, and used by no other agent of your account. Asyx sees the slug. One of another form is refused with `bad_slug`, and one that another agent has with `slug_taken`.

**asyx agent rename** — `asyx agent rename <id|slug|name> <slug>` sets or changes an agent's slug from its own computer, and `--clear` takes it away. You can do the same in the console. The agent's id and name stay.

**A slug or a name wherever an id is taken** — `asyx agent rename`, `asyx agent renew` and `asyx agent rekey` take an agent's slug or name as well as its id. Asyx is asked which agent has it now; when Asyx cannot be reached, the values kept on this computer are used and the command says so.

**Names and slugs in the answers** — `asyx agent list` asks Asyx for the current names and slugs, so a change made in the console shows there; the slug comes first, then the name. When Asyx cannot be reached it lists the values kept on this computer, says that they may be old, and with `--json` has `stale: true`. `asyx agent create --json` answers `agentId`, `name` and `slug`.

**The name and slug in the token answer** — the answer to each token request of an agent carries the agent's current `name` and `slug`; `slug` is null when it has none.

**`asyx --version` without a certificate warning** — `asyx --version` and `-v` answer from the installed package before anything loads TLS, so on a computer with no system certificate folder the answer is the version alone, with no warning beside it.

## What's new in 0.19.0

**The key of an app that accepts agents in this Mac's Secure Enclave** — on a Mac with a Secure Enclave, `asyx app create --accepts-agents` makes the app's key in that chip through the key helper; its folder keeps only a reference, `enclave-key.ref`, readable by you only. Where the chip is missing or fails, the key is made in a file, the answer says `key_storage` `file`, and the next `asyx setup` tries the chip again. `asyx app rekey <id>` gives an app whose key is lost a new key in the chip under the same id; on a Mac restored or moved from another one it answers `app_not_here` and names `asyx setup`, which gives this Computer's apps that accept agents new keys under the same ids, with the same approval. The old key is moved to `~/.asyx/old/app-keys/<appId>/`; nothing is deleted. `asyx status`, `asyx app list` and the `--json` answers of `asyx app create`, `renew`, `rekey` and `remove` name where the app's key is kept. Apps with an address and `asyx app export` are unchanged.

**Agents' keys in this Mac's Secure Enclave** — on a Mac with a Secure Enclave, `asyx agent create` makes the agent's key in that chip through the key helper; the agent's folder keeps only a reference, `enclave-key.ref`, readable by you only. An agent made before moves to the chip at its next renewal, under the same id, and its old key file is moved to `~/.asyx/old/agent-keys/<agentId>/`; nothing is deleted. Where the chip is missing or fails, the agent's key is made in a file, and the next renewal or `asyx setup` tries the chip again. `asyx status` names where each agent's key is (`key_storage` in each entry of `certificates` with `--json`), and so does `asyx agent list --json`. On a Mac whose keys do not work, for example one restored or moved to another Mac, one `asyx setup` gives the Computer and its agents new keys under the same ids, with one approval. Agents on one Mac are not kept apart from each other in this release: a program of the same user can ask the helper to sign with any agent's key kept there, but cannot take it away.

**This Mac's keys in its Secure Enclave** — on a Mac with a Secure Enclave, `asyx setup` makes this Computer's key in that chip, through `asyx-keys`, the key helper that ships with asyx, and gets a new certificate under the same computer id and name; agents, apps and addresses stay. Its folder keeps only a reference to the key, `enclave-key.ref`, readable by you only, and every connection made with it, tunnels and the making of agents and apps, goes through the helper. On a Computer set up before, asyx prints `Run asyx setup once to protect this Mac's keys.` until that is done (never with `--json`, never while a tunnel is open). When tunnels are open, `asyx setup` names them and asks before it goes on, before the link; `--yes` answers it, and with `--json` or no terminal it stops with exit 1 and `tunnels_open`. The old key file is moved to `~/.asyx/old/computer/` once the new key has connected; nothing is deleted. Where the chip is missing or fails, the key stays in a file, setup says so, and the next `asyx setup` tries the chip again. `asyx status` says `Keys: in this Mac's Secure Enclave` or `Keys: in files`, and the `--json` answers of setup, status, agent and app create, renew and rekey name `key_storage`, `enclave` or `file`. A key that does not work says which of three it is: `key_try_again`, `key_run_setup` or `key_reinstall_asyx`; asyx never makes a new key by itself. Windows and Linux keep their keys in files, and `ASYX_KEYS=file` keeps every key in a file.

**Key handling in one module** — every read, write and move of a key file, every new key and every hand-over of a key to TLS moved
into one module of the CLI. Nothing changes for you: the same commands do the same, and `~/.asyx` keeps the same files in the same
places with the same permissions.

**`asyx get onty` starts Onty's installer** — it checks Onty's channel file, release file and archive against Asyx's signatures, keeps the archive in `~/.asyx/onty/<version>/`, unpacks it and starts Onty's installer in your terminal. Onty's licence is accepted on Asyx's approval page, whose link and code the command shows; `--accept-licence` and `--guide` are gone. `--for-upgrade` unpacks a version for Onty's own upgrade, and `--out <folder>` unpacks one to read.

**`asyx get onty` after a move that had finished** — when an earlier move of Onty had finished and only its record could not be ended, `asyx get onty` has the installer end the record, shows its message, starts nothing and ends with 0; the new Onty stays. If the installer answers exit 21 with `record_not_ended`, asyx says the move finished and only its record is left, and that running `asyx get onty` again ends it and keeps the new Onty.

**Onty on a Computer whose Agents are off** — `asyx get onty` shows the link and code of Asyx's approval page, where one approval covers Onty, its agents and its licence; in a terminal it waits for the approval and goes on, and it says so when the approval is denied or the code runs out. `asyx app create --accepts-agents` gives the same link and code. `asyx get onty` also writes asyx's own launcher at `~/.local/bin/asyx`, so Onty starts asyx even when no Node is on the PATH; the install script replaces it, and `asyx uninstall` removes it.

**Onty offered at setup** — when your plan includes Onty and no computer of your Account holds its place yet, the approval page of a plain `asyx setup` asks whether to install Onty on this Computer; tick it, and setup goes on to install Onty. While the place is free, setup and `asyx status` end with a hint on how to install it (`ontyHint` in `--json`).

**An account without a plan, with its kind** — the commands take Asyx's refusal `no_plan` as they take `no_onty_plan`: the same words and the same exit code. With `--json` a refusal of Onty's own calls names the `kind` of plan that is missing, beside its code.

## What's new in 0.18.0

**One kind of app** — Onty's own identity is an app that accepts agents: `asyx app create --ref <id> --accepts-agents` makes it, and the same ref gives the same app, with `"repeated":true`. `asyx app list` shows every app with whether it has an address and accepts agents, `asyx app renew <id>` and `asyx app rekey <id>` give it a new key and certificate, and `asyx app remove --app <id>` gives it back to Asyx with its agents. `asyx agent create --app <id> --request-id <id>` makes an agent for it, and the same request id gives the same agent. `asyx service` and its commands are gone: `asyx service` names `asyx app`.

## What's new in 0.17.0

**One command to install on Linux and WSL** — on Linux with glibc 2.28 or newer, on x64 or arm64, and under WSL on Windows, `curl -fsSL https://www.asyx.ai/install/asyx.sh | bash` installs `asyx` with its own Node and runs `asyx setup`, as on a Mac. It downloads with `wget` where there is no `curl`. `npm install -g asyx` works as before.

## What's new in 0.16.3

**asyx uninstall** removes asyx from this computer. It asks first, and asks apart before it removes `~/.asyx` with its keys. `--yes`, `--remove-keys` and `--json` are for scripts.

## What's new in 0.16.2

**One command to install on a Mac** — on a Mac with Apple silicon and macOS 13.5 or newer, `curl -fsSL https://www.asyx.ai/install/asyx.sh | bash` installs `asyx` with its own Node and runs `asyx setup`. It needs neither Node nor npm. `npm install -g asyx` works as before, there and on every other computer.

**Upgrades by itself** — when you start `asyx`, at most once a day, it looks for a newer release signed by Asyx and uses it from the next start. The command you typed does not wait for it, and a running tunnel keeps its version. An `asyx` installed with npm is upgraded by npm. `asyx upgrade --auto off` turns this off.

**asyx upgrade** — takes the newest release at once, a version you name, or the `stable` channel. `asyx upgrade --back` returns to the version before, and `--dry-run` only says what would change. `asyx status` shows the version, how it was installed, the channel and whether `asyx` upgrades by itself.

**A new key and certificate** — `asyx agent renew <id>` gives an agent a new key, made on this computer, and a new certificate, under the same id. The new certificate is used at once, and the one before it then no longer works. `asyx service renew <id>` does the same for Onty. Nothing renews by itself, a refusal changes nothing, and what an interrupted renewal left is finished or put back by the next command.

**A key that is missing** — `asyx agent rekey <id>` and `asyx service rekey <id>` give a new key and certificate to an agent, or to Onty, whose key file is missing on this computer.

**The agents on this computer** — `asyx agent list` shows each one's id, name and the dates of its certificate. `asyx status` shows the dates too, for each agent and for Onty.

**Get Onty** — with a plan that includes Onty, `asyx get onty` downloads it from Asyx to this computer: the newest version, or the one you name with `--version`. You read and accept Onty's licence before the first download, and again when its text changes. The command checks Asyx's signature and keeps only a file that passes.

**Onty's install guide** — `asyx get onty --guide` downloads the guide, `install.md`, signed by Asyx too.

**For scripts** — the new commands take `--json`; `asyx status --json` has the dates in `certificates`. An agent passes on your acceptance of Onty's licence with `asyx get onty --accept-licence <hash>`.

**The newest agent library** — `asyx agent create` (also with `--service <id>`), `asyx service create --ref <id>` and `asyx service list` run on the newest release of the library for agent identities.

The CLI uses [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) 0.6.0.

## What's new in 0.16.0

**An identity for Onty** — `asyx service create --ref <id>` gives Onty its own Asyx identity: its own id, its own key, made and kept on this computer in `~/.asyx/services/<id>/`, and its own certificate, issued by Asyx. `--ref` is Onty's own id for its installation: run the command again with the same one and you get the same identity. Without `--name` it takes the computer's name. The agents already on this computer then belong to that Onty.

**The Onty identities on this computer** — `asyx service list` shows each one's id, name, ref and state.

**Agents belong to their Onty** — `asyx agent create` ties a new agent to the Onty on this computer. With more than one, name it with `--service <id>`. Without an Onty on the computer it works as before.

**For scripts** — both new commands take `--json` and print one JSON object, with a named reason for each refusal.

The CLI uses [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) 0.3.0.

## What's new in 0.15.0

**Whether the account has the plan** — `asyx status` says whether the account has an Onty plan, the plan that includes agents, also while Agents is off for this computer. Without the plan it says where to get it.

**No waiting without the plan** — without an Onty plan, `asyx agent create` says so at once and where to get the plan, instead of waiting for Agents to be turned on. With the plan and Agents off, it says to turn Agents on on the Computers page of the Asyx console.

**For scripts** — with `--json`, a missing plan reads `"error": "no_plan"` and `"reason": "no_onty_plan"`.

The CLI uses [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) 0.2.0.

## What's new in 0.14.0

**An identity for an AI agent** — `asyx agent create --name "Agent 1"` gives an agent its own Asyx identity: its own name and id, its own key, made and kept on this computer in `~/.asyx/agents/<id>/`, and its own certificate, issued by Asyx. It needs an approved computer, Agents turned on for that computer in the Asyx console, and an Onty plan, the plan that includes agents.

**How this computer stands** — `asyx status` says whether this computer is approved, whether Agents is on for it and, once Agents is on, whether the account has an Onty plan.

**For scripts** — both commands take `--json` and print one JSON object.

**From your own code** — the library [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) creates agent identities from Node.js. The CLI uses it too.

**Commands side by side** — several `asyx` commands can run at the same time and keep the files in `~/.asyx` whole.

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

**One tunnel of each kind per address, with a clear answer** — a second tunnel of the same kind is refused with where the running one is, since when and what it serves, instead of silently taking the address over. `--replace` takes over on purpose (the old tunnel is told and stops), `--wait` keeps trying, and both refusals exit with code 75. See [One tunnel of each kind per address](./README.md#one-tunnel-of-each-kind-per-address).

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

**TCP and UDP tunnels reconnect on their own** — after a network drop or Asyx server maintenance, TCP and UDP tunnels come back with the same hostname and public port, without rerunning the CLI. Previously they ended and had to be started again. See [Other tunnel types](./README.md#other-tunnel-types) for the settings.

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
