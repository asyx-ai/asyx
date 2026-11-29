// Start the server and its tunnel. Everything outside this file (the CLI, the SDK, the file
// system, the output) is passed in, so test/start.test.js runs this path against fakes.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { page } from './page.js';

export class StartError extends Error {} // one line for the user; exit code 1

const MAX_TRIES = 3;
const SETUP_LINE = 'This computer is not set up for Asyx yet. Run `npx asyx setup` first, then `npm start` again.';

/** Is this computer set up with `asyx setup`? (~/.asyx/device.json names a device whose files exist.) */
export function isSetUp({ home, fs }) {
  try {
    const { clientId } = JSON.parse(fs.readFileSync(join(home, '.asyx', 'device.json'), 'utf8'));
    return /^cli_[A-F0-9]{12}$/.test(clientId) && fs.existsSync(join(home, '.asyx', 'certs', clientId, 'manifest.json'));
  } catch { return false; }
}

/** Credentials: ASYX_CREDENTIALS, else the app named in asyx.json, else a new app. Never printed. */
export async function credentialsFor({ env, dir, home, fs, cli, sdk, say, newId }) {
  if (env.ASYX_CREDENTIALS) return { credentials: sdk.credentialsFromEnv(env), source: 'ASYX_CREDENTIALS' };
  const projectFile = join(dir, 'asyx.json');
  if (fs.existsSync(projectFile)) {
    const p = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    const appDir = join(home, '.asyx', 'apps', String(p.appId || ''));
    let app = null;
    try { app = JSON.parse(fs.readFileSync(join(appDir, 'app.json'), 'utf8')); } catch {}
    if (!/^app_[A-F0-9]{12}$/.test(String(p.appId)) || !app || app.status !== 'active' || !fs.existsSync(join(appDir, 'private.pem.key'))) {
      throw new StartError(`The app ${p.app || p.appId} named in asyx.json has no credentials on this computer. Set ASYX_CREDENTIALS (from \`asyx app export\`), or delete asyx.json to create a new app.`);
    }
    return { credentials: sdk.credentialsFromDir(appDir), source: p.app };
  }
  if (!isSetUp({ home, fs })) throw new StartError(SETUP_LINE);
  for (let i = 1; i <= MAX_TRIES; i++) {
    const name = `hello-${newId().replace(/-/g, '').slice(0, 8)}`;
    say(`Creating an app named ${name} on your Asyx account (it takes one of your addresses)…`);
    const r = await cli(['app', 'create', name, '--hostname', name, '--json'], { cwd: dir });
    if (r.code === 0 && r.json?.ok) return { credentials: sdk.credentialsFromDir(r.json.dir), source: name, created: true };
    const e = r.json?.error || '';
    if (r.code === 3 || /^hostname_/.test(e)) { if (i < MAX_TRIES) say(`${name} is taken; trying another name.`); continue; }
    if (e === 'address_limit_reached') throw new StartError(`Your account is at its address limit${r.json.limit ? ` (${r.json.limit})` : ''}. Delete an address on asyx.ai/console/devices, or set ASYX_CREDENTIALS to an existing app.`);
    if (e === 'setup_required') throw new StartError(SETUP_LINE);
    throw new StartError(`Could not create the app (${e || `asyx exited with ${r.code}`}). Nothing was kept; run npm start again.`);
  }
  throw new StartError(`Three hello-<id> names in a row were taken, which should not happen. Stopping; run npm start again.`);
}

/** The web server: 127.0.0.1 only, a free port, the page and a small stats endpoint. */
export function startServer({ now = Date.now } = {}) {
  const started = now(); let visits = 0;
  const server = http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    const base = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...base, Allow: 'GET, HEAD' }); return res.end(); }
    if (path === '/api/hello') {
      res.writeHead(200, { ...base, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message: 'Hello, world', visits, uptimeSeconds: Math.floor((now() - started) / 1000) }));
    }
    if (path !== '/') { res.writeHead(404, { ...base, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found\n'); }
    visits++;
    const nonce = randomBytes(16).toString('base64');
    res.writeHead(200, { ...base, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
    res.end(req.method === 'HEAD' ? undefined : page(nonce));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/** The whole start: credentials, server, tunnel, clean stop. Returns { url, stop }. */
export async function start({ env = process.env, dir, home, fs, cli, sdk, say = console.log, newId, onSignal = (s, f) => process.once(s, f), exit = (c) => process.exit(c) }) {
  const { credentials } = await credentialsFor({ env, dir, home, fs, cli, sdk, say, newId });
  const { server, port } = await startServer();
  let tunnel;
  try {
    const asyx = await sdk.Asyx.connect({ credentials });
    tunnel = await asyx.http({ port });
  } catch (e) { server.close(); throw new StartError(`The tunnel did not open: ${e?.message || e}`); }
  say(`\n  Hello, world is live at ${tunnel.url}\n  (serving 127.0.0.1:${port}; Ctrl+C stops it)\n`);
  let stopping = null;
  const stop = () => (stopping ||= (async () => {
    try { await tunnel.close(); } catch {}
    await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
  })());
  for (const s of ['SIGINT', 'SIGTERM']) onSignal(s, async () => { say('\nStopping: closing the tunnel and the server.'); await stop(); exit(0); });
  return { url: tunnel.url, port, stop };
}
