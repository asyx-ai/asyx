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
`RevokedError`, `SetupRequiredError`, `CapExceededError`, `CredentialsError`, `ConnectionError`.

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
