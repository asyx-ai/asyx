// The start path against a fake CLI and a fake SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { start, StartError } from '../src/start.js';

const HOME = '/home/dev'; const DIR = '/work/hello-world';
const SECRET = 'FAKE-KEY-MATERIAL-FOR-TESTS';

function memfs(files = {}) {
  const f = { ...files };
  return { files: f, existsSync: (p) => p in f, readFileSync: (p) => { if (!(p in f)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return f[p]; } };
}
const setUp = () => ({ [`${HOME}/.asyx/device.json`]: JSON.stringify({ clientId: 'cli_0123456789AB' }), [`${HOME}/.asyx/certs/cli_0123456789AB/manifest.json`]: '{}' });
const appFiles = (appId, status = 'active') => ({ [`${HOME}/.asyx/apps/${appId}/app.json`]: JSON.stringify({ appId, status }), [`${HOME}/.asyx/apps/${appId}/private.pem.key`]: SECRET });

function harness({ files = {}, env = {}, answers = [] } = {}) {
  const fs = memfs(files); const calls = []; const said = []; const signals = {}; const tunnels = [];
  const cli = async (args, o) => {
    calls.push({ args, cwd: o.cwd });
    const a = answers.shift() || { code: 0, json: { ok: true } };
    if (a.code === 0 && a.json?.ok) { a.json.dir = `${HOME}/.asyx/apps/app_AAAAAAAAAAAA`; fs.files[`${DIR}/asyx.json`] = JSON.stringify({ app: args[2], appId: 'app_AAAAAAAAAAAA' }); }
    return a;
  };
  const sdk = {
    credentialsFromEnv: () => ({ identityId: 'app_ENVENVENVENV', privateKeyPem: SECRET }),
    credentialsFromDir: (d) => ({ identityId: d.split('/').pop(), privateKeyPem: SECRET }),
    Asyx: { connect: async ({ credentials }) => ({ http: async ({ port }) => { const t = { url: `http://127.0.0.1:${port}`, port, credentials, closed: false, close: async () => { t.closed = true; } }; tunnels.push(t); return t; } }) },
  };
  let n = 0; const ids = ['0f1e2d3c-aaaa-4bbb-8ccc-000000000001', '9a8b7c6d-aaaa-4bbb-8ccc-000000000002', '11223344-aaaa-4bbb-8ccc-000000000003', '55667788-aaaa-4bbb-8ccc-000000000004'];
  const run = () => start({ env, dir: DIR, home: HOME, fs, cli, sdk, say: (s) => said.push(s), newId: () => ids[n++], onSignal: (s, f) => { signals[s] = f; }, exit: () => {} });
  return { fs, calls, said, signals, tunnels, run };
}

test('first start on a set-up computer says what it will create, then runs asyx app create hello-<8 hex> --hostname hello-<8 hex>', async () => {
  const h = harness({ files: setUp() });
  const r = await h.run();
  assert.deepEqual(h.calls[0], { args: ['app', 'create', 'hello-0f1e2d3c', '--hostname', 'hello-0f1e2d3c', '--json'], cwd: DIR });
  assert.match(h.said[0], /^Creating an app named hello-0f1e2d3c on your Asyx account/);
  assert.equal(h.tunnels[0].credentials.identityId, 'app_AAAAAAAAAAAA');
  await r.stop();
});

test('a taken name (exit 3) tries a new UUID, at most three times, then stops with the reason', async () => {
  let h = harness({ files: setUp(), answers: [{ code: 3, json: { ok: false, error: 'hostname_taken' } }, { code: 0, json: { ok: true } }] });
  let r = await h.run();
  assert.deepEqual(h.calls.map((c) => c.args[2]), ['hello-0f1e2d3c', 'hello-9a8b7c6d']);
  await r.stop();
  const taken = { code: 3, json: { ok: false, error: 'hostname_taken' } };
  h = harness({ files: setUp(), answers: [taken, { ...taken }, { ...taken }] });
  await assert.rejects(h.run(), (e) => e instanceof StartError && /Three hello-<id> names in a row were taken/.test(e.message));
  assert.equal(h.calls.length, 3); assert.equal(h.tunnels.length, 0);
});

test('serves the Hello, world page on 127.0.0.1 at a free port, opens the tunnel to that port and prints the URL', async () => {
  const h = harness({ files: setUp() });
  const r = await h.run();
  assert.equal(h.tunnels[0].port, r.port);
  assert.ok(h.said.some((s) => s.includes(`Hello, world is live at ${r.url}`)));
  const res = await fetch(r.url + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<h1>Hello,<br><span>world\.<\/span><\/h1>/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  const api = await (await fetch(r.url + '/api/hello')).json();
  assert.equal(api.message, 'Hello, world'); assert.equal(api.visits, 1);
  await r.stop();
});

test('the server listens on 127.0.0.1 only', () => {
  assert.match(readFileSync(new URL('../src/start.js', import.meta.url), 'utf8'), /server\.listen\(0, '127\.0\.0\.1'/);
});

test('a later start reuses the app named in asyx.json and creates nothing; the project holds no secret', async () => {
  const h = harness({ files: { ...setUp(), ...appFiles('app_BBBBBBBBBBBB'), [`${DIR}/asyx.json`]: JSON.stringify({ app: 'hello-0f1e2d3c', appId: 'app_BBBBBBBBBBBB' }) } });
  const r = await h.run();
  assert.equal(h.calls.length, 0);
  assert.equal(h.tunnels[0].credentials.identityId, 'app_BBBBBBBBBBBB');
  for (const [p, v] of Object.entries(h.fs.files)) if (p.startsWith(DIR)) assert.ok(!String(v).includes(SECRET), p);
  await r.stop();
});

test('with ASYX_CREDENTIALS it uses those and creates nothing (even on a computer that is not set up)', async () => {
  const h = harness({ env: { ASYX_CREDENTIALS: '{"appId":"app_ENVENVENVENV"}' } });
  const r = await h.run();
  assert.equal(h.calls.length, 0);
  assert.equal(h.tunnels[0].credentials.identityId, 'app_ENVENVENVENV');
  await r.stop();
});

test('not set up and no ASYX_CREDENTIALS: one line saying to run npx asyx setup, nothing created, nothing printed before it', async () => {
  const h = harness();
  await assert.rejects(h.run(), (e) => e instanceof StartError && e.message === 'This computer is not set up for Asyx yet. Run `npx asyx setup` first, then `npm start` again.');
  assert.equal(h.calls.length, 0); assert.deepEqual(h.said, []);
});

test('SIGINT and SIGTERM close the tunnel and the server', async () => {
  for (const sig of ['SIGINT', 'SIGTERM']) {
    const h = harness({ files: setUp() });
    const r = await h.run();
    await h.signals[sig]();
    assert.equal(h.tunnels[0].closed, true);
    await assert.rejects(fetch(r.url + '/'));
  }
});

test('at the address limit: one line, nothing kept', async () => {
  const h = harness({ files: setUp(), answers: [{ code: 1, json: { ok: false, error: 'address_limit_reached', limit: 10 } }] });
  await assert.rejects(h.run(), (e) => e instanceof StartError && /address limit \(10\)/.test(e.message) && !e.message.includes('\n'));
  assert.equal(h.tunnels.length, 0);
});

test('the app in asyx.json has no credentials here: says to set ASYX_CREDENTIALS or delete asyx.json; creates nothing', async () => {
  for (const extra of [{}, appFiles('app_BBBBBBBBBBBB', 'revoked')]) {
    const h = harness({ files: { ...setUp(), ...extra, [`${DIR}/asyx.json`]: JSON.stringify({ app: 'hello-0f1e2d3c', appId: 'app_BBBBBBBBBBBB' }) } });
    await assert.rejects(h.run(), (e) => e instanceof StartError && /hello-0f1e2d3c named in asyx\.json has no credentials on this computer\. Set ASYX_CREDENTIALS .*or delete asyx\.json/.test(e.message));
    assert.equal(h.calls.length, 0);
  }
});

test('credentials are never printed', async () => {
  const h = harness({ files: setUp() });
  const r = await h.run(); await h.signals.SIGTERM();
  assert.ok(h.said.every((s) => !s.includes(SECRET)));
  await r.stop();
});

test('pinned published packages only; asyx.json is git-ignored', () => {
  const p = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(p.dependencies).sort(), ['@asyx/tunnel', 'asyx']);
  for (const v of Object.values(p.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.match(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'), /^asyx\.json$/m);
});
