# Hello, world, on a public HTTPS address

A tiny Node.js web server that opens its own [Asyx](https://www.asyx.ai) tunnel when it starts and
prints a public `https://hello-<id>.tunnel.asyx.ai` address. No hostname to pick, no ports to open, no
deploy. It works on any Asyx account.

## Before you start

Set up this computer with Asyx once (it signs you in and registers the computer):

```sh
npx asyx setup
```

## Run it

```sh
git clone https://github.com/asyx-ai/asyx && cd asyx/examples/hello-world
npm install
npm start
```

On the first start it says what it is about to do, then creates an app for itself named
`hello-<8 characters of a random UUID>`. A UUID name is free on every account, so there is nothing to
choose. Then it prints the address:

```
Creating an app named hello-3f9c2a1b on your Asyx account (it takes one of your addresses)…

  Hello, world is live at https://hello-3f9c2a1b.tunnel.asyx.ai
  (serving 127.0.0.1:53817; Ctrl+C stops it)
```

Open it from any phone or browser. Later starts reuse the same app and address. Ctrl+C (or SIGTERM)
closes the tunnel and the server together.

## What it creates on your account

- **One address.** The `hello-<id>` hostname is one of your account's addresses (ten on the standard
  plan).
- **One app** with its own credentials. They stay on this computer in `~/.asyx/apps/<appId>/`, readable
  only by you. The project gets only `asyx.json`, which names the app, holds no secrets and is
  git-ignored.
- **An "app created" email.** The account owner receives it, as for any new app.

## Run it on a server instead

Export the app's credentials on the computer that created it, then give them to the server. Nothing
is created there.

```sh
asyx app export hello-3f9c2a1b --out hello.json      # owner-only file; keep it out of git
ASYX_CREDENTIALS=hello.json npm start                 # or the JSON itself
```

## Remove it afterwards

1. On [asyx.ai/console/devices](https://www.asyx.ai/console/devices), choose **Delete app and
   address** for `hello-<id>`. This frees the address.
2. On the computer that created it, run `npx asyx app forget hello-<id>`, then delete `asyx.json`.

## If something goes wrong

Each problem prints one line and creates nothing:

| Message | What to do |
| --- | --- |
| This computer is not set up for Asyx yet | Run `npx asyx setup`. |
| Your account is at its address limit | Delete an address on the Devices page, or use `ASYX_CREDENTIALS`. |
| The app … named in asyx.json has no credentials on this computer | Set `ASYX_CREDENTIALS`, or delete `asyx.json` to create a new app. |

## How it works

`server.js` starts the server on `127.0.0.1` at a free port. `src/start.js` gets credentials, from
`ASYX_CREDENTIALS`, from the app in `asyx.json`, or by running `asyx app create`. It then opens the
tunnel with [`@asyx/tunnel`](https://www.npmjs.com/package/@asyx/tunnel):

```js
import { Asyx } from '@asyx/tunnel';
const asyx = await Asyx.connect({ credentials });
const tunnel = await asyx.http({ port });
console.log(tunnel.url);
```

The page itself is `src/page.js`, one self-contained file with no external scripts or fonts. It's
served with a strict Content-Security-Policy. `npm test` runs the start path against a fake CLI and a
fake SDK.
