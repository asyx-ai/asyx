# @asyx/tunnel

Serve a local port of your Node.js app at a stable `https://<name>.tunnel.asyx.ai` address, with the
app's own identity. Node 18.17+.

    npm install @asyx/tunnel

## 1. Create the app (once, on a computer set up with `asyx setup`)

    npx asyx app create orders-api

## 2. Give the credentials to the machine that runs the app

    asyx app export orders-api --out /secure/place/orders-api.json   # owner-only file
    export ASYX_CREDENTIALS=/secure/place/orders-api.json             # or the JSON itself

## 3. Open the tunnel

```js
import { Asyx } from '@asyx/tunnel';

const asyx = await Asyx.connect({ credentials: Asyx.credentialsFromEnv() });
const tunnel = await asyx.http({ port: 3000 });
console.log(`Serving ${tunnel.url}`);

tunnel.on('notice', (n) => {
  if (n.code === 'local_service_unreachable') console.warn('app not answering; visitors see a 502 page');
});

process.on('SIGTERM', () => tunnel.close()); // also done for you on SIGINT/SIGTERM
```

Errors are typed: `HostnameNotAssignedError`, `AddressInUseError` (pass `replace: true` to take over),
`RevokedError`, `SetupRequiredError`, `CapExceededError`, `CredentialsError`, `ConnectionError`,
`ClockError` (this computer's clock is, or may be, wrong; `details.offsetMs` when known).

Keep the credentials out of your repository; see AGENTS.md and https://www.asyx.ai/docs.

## 4. Replace the app's certificate (optional)

```js
await tunnel.close();                       // close this app's tunnels first
const fresh = await asyx.rotate({
  save: async (creds) => { /* write creds where the app keeps its credentials (a secret store, a 0600 file) */ },
});
// asyx now uses the new certificate; open the tunnel again
```

The new key is made on this machine and never leaves it. The old certificate keeps working until the
first request over the new one, then it is switched off. If `save` throws, nothing changes and the
unused new certificate expires after about 10 minutes. `rotate()` without `save` refuses.

## What's new in 0.2.10

**A friendlier page while your app isn't answering** — when a tunnel is open and the app behind it doesn't answer, visitors now see
"This page isn't answering right now", with a button to try again and a hint for you.

**A wrong clock no longer ends a tunnel** — when the computer's date or time is wrong, tunnels now open, renew and keep working. If a
secure connection is refused because of the clock, you get a `ClockError` (code `computer_clock_wrong`): `details.offsetMs` says how
far the clock is ahead of the server (behind: negative), or is `null` when that isn't known.

## What's new in 0.2.9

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
gave the visitor a 502. Longer headers still do, and the tunnel emits the notice `local_answer_headers_too_long`.

## What's new in 0.2.8

**Key handling in one module** — every read of a key, every new key and every hand-over of a key to TLS moved into one module of the package. Nothing changes for you: the same calls take the same credentials and keep the same files.

## What's new in 0.2.7

**The newest MQTT library** — it uses `@asyx/mqtt-core` 0.1.3, named by its exact version. Nothing else changes.

## What's new in 0.2.6

**Relays are always checked** — the SDK connects only to genuine Asyx relays and always checks their certificates.

**Clean installs** — a fresh `npm install @asyx/tunnel` reports no audit warnings.

## What's new in 0.2.5

**Small requests are no longer held behind a large download** — while one visitor downloads a large response through a tunnel, other requests on the same tunnel keep being answered instead of waiting for the whole download to finish. Large downloads keep their speed. Earlier versions keep the old behaviour, so update to get this.

## What's new in 0.2.4

**Tunnels keep renewing through a relay restart** — if the relay restarts at the moment a tunnel renews its token, the tunnel reconnects with the new token as soon as the relay is back and keeps renewing. Before, such a tunnel could stop renewing and drop when its token ran out.

**`close()` returns promptly** — closing a tunnel while it waits for the relay ends the wait at once, so your process can exit.

**Coming back after a closed lease is more robust** — a tunnel whose lease was closed reopens even when the relay is briefly unreachable at that moment.

Already in earlier versions: `close()` tells the cloud the tunnel stopped, so its address is free for the next start at once, and a tunnel whose lease was closed (for example after the computer slept through it) reopens on the same address by itself, emits `reopened`, and emits `reopen_refused` with the reason when the cloud refuses.
