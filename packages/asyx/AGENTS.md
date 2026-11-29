# Asyx tunnels from code: instructions for coding agents

Use these rules when you add an Asyx tunnel to a project with `@asyx/tunnel` or the `asyx` CLI.

## Create the app identity (once, on a set-up computer)

    asyx app create <name>                 # new address <name>.tunnel.asyx.ai
    asyx app create <name> --address fast  # or pin it to an existing address of the account

This writes `asyx.json` (no secrets) in the project and keeps the credentials in
`~/.asyx/apps/<appId>/` on this computer only.

## Credentials: never in the project

- Never copy the private key into the repository, a `.env` file that is committed, logs, issues or chat.
- Never print the key. `asyx app export <name>` refuses to print to a terminal without `--print`.
- Hand credentials to a server with `asyx app export <name> --out <path>` (an owner-only file) or a
  pipe into your secret store, then set `ASYX_CREDENTIALS` to that JSON (or to the file's path).
- `asyx.json` is safe to commit: it names the app and its address only.

## When an app is revoked or deleted

- `asyx app list` shows each app's state as the service knows it: active, revoked or deleted.
- A revoked app can no longer open tunnels; `asyx tunnel --app` says so (the SDK reports a refused connection). Replace it with
  `asyx app create <new-name> --address <its address> --replace` (the address moves to the new app), then delete the old one in the console.
- A deleted app's credentials are removed from this computer the next time any `asyx app` command runs;
  `asyx app forget <name>` removes them at once. `asyx.json` in the project is left alone.

## Open the tunnel

    import { Asyx } from '@asyx/tunnel';
    const asyx = await Asyx.connect({ credentials: Asyx.credentialsFromEnv() });
    const tunnel = await asyx.http({ port: 3000 });  // serves https://<the app's address>
    // ...
    await tunnel.close();                              // releases the lease at once

- An app serves only its own address. Passing another `hostname` throws `HostnameNotAssignedError`.
- If the address already has a live tunnel, `http()` throws `AddressInUseError` (see `error.details`);
  pass `replace: true` only when taking over is intended.
- The SDK never calls `process.exit` and never logs credentials or request bodies. Pass a `logger` to see
  what it does; it is quiet by default.
- Port mode only: your app keeps listening on its own port; the tunnel forwards to `localhost:<port>`.
