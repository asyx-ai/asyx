import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { EXIT, describeAnswer } from '../lib/naming.js';
import { keepPrivate, setMode } from '../lib/private-modes.js';
import { asyxFolder, withFolderLock, writeSafely } from '@asyx/agent/folder';
import { KEY_WORDS, cmdNewCertificate, failed, parse as parseOptions, waiting, wrongKeyWord } from './agent.js';
import { credentialsFor, copyForExport, keyStorageOf, keptInChip } from '../lib/keys.js';
import { here } from '../lib/key-storage.js';
import { rmSync } from '../lib/remove.js';
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
const CA_URL = 'https://www.amazontrust.com/repository/AmazonRootCA1.pem';
export const appsDir = (home = os.homedir()) => path.join(home, '.asyx', 'apps');
export const newAppId = () => `app_${randomBytes(6).toString('hex').toUpperCase()}`;
function keptApps(home) {
    keepPrivate(home);
    const dir = appsDir(home);
    if (!fs.existsSync(dir))
        return [];
    return fs.readdirSync(dir).filter((d) => /^app_[0-9A-F]{12}$/.test(d)).map((d) => {
        try {
            return { ...JSON.parse(fs.readFileSync(path.join(dir, d, 'app.json'), 'utf8')), dir: path.join(dir, d) };
        }
        catch {
            return null;
        }
    }).filter(Boolean);
}
export const localApps = (home) => keptApps(home).filter((a) => a.acceptsAgents !== true);
const agentsApp = (idOrName, home) => keptApps(home).find((a) => a.acceptsAgents === true && (a.appId === idOrName || (a.name && a.name.toLowerCase() === String(idOrName).toLowerCase()))) || null;
export const appsForAgents = (home, computerId) => keptApps(home).filter((a) => a.acceptsAgents === true && a.own !== true && a.status === 'active' && a.computerId === computerId);
export const thisApp = (own) => (own ? 'This app' : 'This Onty');
export const isOwnApp = (home, appId) => keptApps(home).some((a) => a.appId === appId && a.own === true);
export const isIndependent = (dir) => { try {
    return !JSON.parse(fs.readFileSync(path.join(dir, 'agent.json'), 'utf8')).appId;
}
catch {
    return false;
} };
export const appsInChip = (home, computerId) => keptApps(home).filter((a) => a.acceptsAgents === true && a.status === 'active' && a.computerId === computerId && (a.keyForm === undefined ? keptInChip(a.dir) : a.keyForm === 2));
export const findLocalApp = (name, home) => localApps(home).find((a) => a.name === name) || null;
async function deviceCredentials() {
    const { loadAwsIotConfig } = await import('../lib/aws-iot-config.js');
    const prev = process.env.ASYX_CLIENT_ID;
    delete process.env.ASYX_CLIENT_ID;
    try {
        const cfg = await loadAwsIotConfig();
        const { endpoint, clientId, tls } = credentialsFor(cfg);
        return { endpoint, region: cfg.region, clientId, caPath: cfg.caPath, tls };
    }
    finally {
        if (prev !== undefined)
            process.env.ASYX_CLIENT_ID = prev;
    }
}
async function defaultSend(credentials, command) {
    const { sendAppCreate } = await import('#tunnel-core/flows/identity.js');
    const { default: logger } = await import('#tunnel-core/lib/logger.js');
    return sendAppCreate({ credentials, command, logger });
}
async function defaultStatus(credentials, appIds) {
    const { sendAppStatus } = await import('#tunnel-core/flows/identity.js');
    const { default: logger } = await import('#tunnel-core/lib/logger.js');
    return sendAppStatus({ credentials, command: { appIds }, logger });
}
async function defaultKeyAndCsr(appId, dir) {
    const { ensureKeyAndCsr } = await import('../lib/csr.js');
    return ensureKeyAndCsr(appId, { dir });
}
const REFUSALS = {
    no_tunnel_plan: 'This account has no tunnel plan, so it cannot use tunnels.',
    devices_only: 'Only a device can create apps. Run this on a computer set up with asyx setup.',
    identity_refused: 'The service did not accept this device\'s certificate. Run asyx setup again.',
    account_not_migrated: 'This device is not set up for your account yet. Run asyx setup again; if that does not help, contact support@asyx.ai.',
    csr_invalid: 'The certificate request was not accepted. Run the command again.',
    invalid_name: 'An app name is 3 to 30 characters: lowercase letters, digits and hyphens, not starting or ending with a hyphen.',
    address_not_in_account: 'That address is not one of your account\'s addresses.',
    app_exists_other_request: 'An app with this name is being created from another request or another device.',
    app_id_taken: 'That app id is already used. Run the command again.',
    create_in_progress: 'This app is still being created. Run the command again in a moment.',
    create_failed_retry: 'The app could not be created and nothing was kept. Run the command again.',
    account_changed_retry: 'The account changed at the same moment. Run the command again.',
    no_port_block: 'This account has no port block yet. Contact support@asyx.ai.',
    address_exists: 'That address is already on your account.',
};
function parse(args) {
    const o = { json: false, rest: [] };
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--json')
            o.json = true;
        else if (a === '--random')
            o.random = true;
        else if (a === '--print')
            o.print = true;
        else if (a === '--replace')
            o.replace = true;
        else if (a === '--hostname' || a === '--address' || a === '--out') {
            const v = args[++i];
            if (!v || v.startsWith('--'))
                return { error: `${a} needs a value` };
            o[a.slice(2)] = v;
        }
        else if (a.startsWith('--'))
            return { error: `unknown option ${a}` };
        else
            o.rest.push(a);
    }
    return o;
}
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
export async function reconcileApps({ home = os.homedir(), credentials = deviceCredentials, status = defaultStatus, out = console.log, quiet = false } = {}) {
    const apps = localApps(home).filter((a) => a.status === 'active' || a.status === 'revoked');
    const result = { checked: false, states: {}, removed: [] };
    if (!apps.length)
        return { ...result, checked: true };
    let creds;
    try {
        creds = await credentials();
    }
    catch {
        return { ...result, reason: 'no_device' };
    }
    let r;
    try {
        r = await status(creds, apps.map((a) => a.appId));
    }
    catch {
        return { ...result, reason: 'unreachable' };
    }
    if (!r?.ok)
        return { ...result, reason: r?.error || 'refused' };
    for (const s of r.apps || []) {
        const app = apps.find((a) => a.appId === s.appId);
        if (!app)
            continue;
        result.states[s.appId] = s;
        if (s.status === 'deleted') {
            if (!quiet)
                out(`App ${app.name} was deleted${s.deletedAt ? ` on ${day(s.deletedAt)}` : ''}. Removing its credentials from this machine (${app.dir}).`);
            rmSync(app.dir, { recursive: true, force: true });
            result.removed.push(app.name);
        }
        else if (s.status === 'revoked' && app.status !== 'revoked') {
            locked(home, () => writeJson(path.join(app.dir, 'app.json'), { ...JSON.parse(fs.readFileSync(path.join(app.dir, 'app.json'), 'utf8')), status: 'revoked', revokedAt: s.revokedAt || null }));
        }
    }
    return { ...result, checked: true };
}
export function stoppedAppLine(name, s) {
    if (!s)
        return null;
    if (s.status === 'revoked')
        return `App ${name} was revoked${s.revokedAt ? ` on ${day(s.revokedAt)}` : ''}; it can no longer open tunnels. Create a replacement with asyx app create <new-name> --address ${s.address || '<address>'} --replace, or delete it in the console.`;
    if (s.status === 'deleted')
        return `App ${name} was deleted${s.deletedAt ? ` on ${day(s.deletedAt)}` : ''}; its credentials have been removed from this machine.`;
    if (s.status === 'unknown')
        return `App ${name} is not an app of this computer's account. If it was made under another account, run it there; otherwise asyx app forget ${name}.`;
    return null;
}
export async function cmdAppCreate(args, { home = os.homedir(), cwd = process.cwd(), send = defaultSend, status = defaultStatus, credentials = deviceCredentials, keyAndCsr = defaultKeyAndCsr, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    const usage = 'Usage: asyx app create <name> [--hostname <label> | --random | --address <existing> [--replace]] [--json]';
    if (o.error || o.rest.length !== 1) {
        err(o.error ? `${o.error}\n${usage}` : usage);
        return EXIT.USAGE;
    }
    if ([o.hostname, o.random, o.address].filter(Boolean).length > 1) {
        err(`--hostname, --random and --address are exclusive.\n${usage}`);
        return EXIT.USAGE;
    }
    if (o.replace && !o.address) {
        err(`--replace takes another app's address: use it with --address <existing>.\n${usage}`);
        return EXIT.USAGE;
    }
    const name = o.rest[0].trim().toLowerCase();
    if (!LABEL_RE.test(name)) {
        err(REFUSALS.invalid_name);
        return EXIT.USAGE;
    }
    const say = (obj, line) => { if (o.json)
        out(JSON.stringify(obj));
    else if (line)
        out(line); };
    await reconcileApps({ home, credentials, status, out: o.json ? () => { } : out });
    const local = findLocalApp(name, home);
    if (local && local.status === 'revoked') {
        err(`App ${name} was revoked. Choose another name for its replacement (asyx app create <new-name> --address ${local.address || '<address>'} --replace), or delete ${name} in the console first.`);
        return EXIT.FAILED;
    }
    if (local && local.status === 'active') {
        say({ ok: true, exists: true, appId: local.appId, name, hostname: local.hostname, credentials: 'this_machine', dir: local.dir }, `App ${name} already exists (${local.appId}, ${local.hostname}). Its credentials are on this machine in ${local.dir}.`);
        return EXIT.OK;
    }
    let creds;
    try {
        creds = await credentials();
    }
    catch {
        say({ ok: false, error: 'setup_required' });
        if (!o.json)
            err('This computer is not set up yet. Run asyx setup first.');
        return EXIT.FAILED;
    }
    const appId = local?.appId || newAppId();
    const dir = path.join(appsDir(home), appId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    setMode(dir, 0o700);
    const { csrPem } = await keyAndCsr(appId, dir);
    if (!local)
        locked(home, () => writeJson(path.join(dir, 'app.json'), { appId, name, status: 'pending', createdBy: creds.clientId }));
    let r;
    try {
        r = await send(creds, { name, csrPem, ...(o.hostname ? { hostname: o.hostname } : {}), ...(o.random ? { random: true } : {}), ...(o.address ? { address: o.address } : {}), ...(o.replace ? { replace: true } : {}) });
    }
    catch (e) {
        say({ ok: false, error: e.code || 'network_error', message: e.message });
        if (!o.json)
            err(`Could not reach the service: ${e.message}. Run the same command again; it will not create a second app.`);
        return EXIT.FAILED;
    }
    if (r?.ok && r.exists) {
        rmSync(dir, { recursive: true, force: true });
        say({ ...r, credentials: 'another_machine' }, `App ${name} already exists (${r.appId}, ${r.hostname}). Its credentials are on another machine${r.createdBy ? ` (created from device ${r.createdBy})` : ''}; export them there with asyx app export ${name}.`);
        return EXIT.OK;
    }
    if (r?.ok) {
        locked(home, () => {
            writeSafely(path.join(dir, 'device.pem.crt'), r.certificatePem);
            writeSafely(path.join(dir, 'AmazonRootCA1.pem'), fs.readFileSync(creds.caPath));
            writeJson(path.join(dir, 'manifest.json'), { endpoint: r.endpoint || creds.endpoint, region: creds.region || 'us-east-1' });
            writeJson(path.join(dir, 'app.json'), { appId: r.appId, name, hostname: r.hostname, address: r.address, status: 'active', createdBy: creds.clientId });
            for (const f of fs.readdirSync(dir))
                setMode(path.join(dir, f), 0o600);
        });
        fs.writeFileSync(path.join(cwd, 'asyx.json'), json({ app: name, appId: r.appId, hostname: r.hostname }), { mode: 0o644 });
        say({ ok: true, appId: r.appId, name, hostname: r.hostname, address: r.address, dir, key_storage: keyStorageOf(dir), project: path.join(cwd, 'asyx.json') }, `App ${name} created (${r.appId}): it serves https://${r.hostname}${r.replaces ? `\nIt replaces ${r.replaces}, which can no longer serve this address; revoke or delete it in the console.` : ''}\nCredentials: ${dir} (only on this machine)\nProject: asyx.json written here (no secrets)\nRun it: asyx tunnel --http --port <port> --app ${name}`);
        return EXIT.OK;
    }
    const e = r?.error || 'refused';
    if (!['create_in_progress', 'app_exists_other_request'].includes(e))
        rmSync(dir, { recursive: true, force: true });
    if (o.json)
        out(JSON.stringify(r));
    if (/^hostname_/.test(e)) {
        if (!o.json) {
            const label = o.hostname || name;
            err(describeAnswer({ status: e, label, hostname: `${label}.tunnel.asyx.ai`, suggestions: r.suggestions || [] }));
        }
        return EXIT.NAME_UNAVAILABLE;
    }
    if (!o.json) {
        if (e === 'address_limit_reached')
            err(`Your plan${r.plan ? `, ${r.plan},` : ''} allows ${r.limit} ${r.limit === 1 ? 'address' : 'addresses'} and they are all in use. Delete one in the console first, or use --address <existing>.`);
        else if (e === 'address_has_app')
            err(`${r.address} already has an app (${r.app}). An address has at most one app; to replace that app, add --replace.`);
        else
            err(REFUSALS[e] || `The service refused the request (${e}).`);
    }
    return EXIT.FAILED;
}
export async function cmdAppExport(args, { home = os.homedir(), stdoutIsTTY = process.stdout.isTTY, write = (s) => process.stdout.write(s), status = defaultStatus, credentials = deviceCredentials, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error || o.rest.length !== 1) {
        err('Usage: asyx app export <name> (--out <path> | --print)');
        return EXIT.USAGE;
    }
    const keeps = agentsApp(o.rest[0].trim(), home);
    if (keeps) {
        err(EXPORT_REFUSED(keeps));
        return EXIT.FAILED;
    }
    const rec = await reconcileApps({ home, credentials, status, out: err });
    const app = findLocalApp(o.rest[0].trim().toLowerCase(), home);
    if (app && app.status === 'revoked') {
        err(stoppedAppLine(app.name, rec.states[app.appId] || { status: 'revoked', revokedAt: app.revokedAt, address: app.address }));
        return EXIT.FAILED;
    }
    if (!app || app.status !== 'active') {
        err(`No app named ${o.rest[0]} on this machine. asyx app list shows the apps kept here.`);
        return EXIT.FAILED;
    }
    const read = (f) => fs.readFileSync(path.join(app.dir, f), 'utf8');
    const bundle = JSON.stringify({ appId: app.appId, name: app.name, hostname: app.hostname, ...JSON.parse(read('manifest.json')), certificatePem: read('device.pem.crt'), privateKeyPem: copyForExport(app.dir), caPem: read('AmazonRootCA1.pem') }, null, 2) + '\n';
    if (o.out) {
        fs.writeFileSync(o.out, bundle, { mode: 0o600 });
        fs.chmodSync(o.out, 0o600);
        out(`Wrote ${app.name}'s credentials to ${o.out} (owner-only). Keep it out of your project and version control.`);
        return EXIT.OK;
    }
    if (stdoutIsTTY && !o.print) {
        err('This would print a private key to the terminal. Use --out <path>, pipe it, or add --print.');
        return EXIT.USAGE;
    }
    write(bundle);
    return EXIT.OK;
}
export async function cmdAppList(args, { home = os.homedir(), status = defaultStatus, credentials = deviceCredentials, transport, timeoutMs, out = console.log } = {}) {
    const json = args.includes('--json');
    const rec = await reconcileApps({ home, credentials, status, out: json ? () => { } : out });
    const apps = localApps(home).map(({ appId, name, hostname, status: local }) => {
        const s = rec.states[appId];
        return { appId, name, hostname: s?.hostname || hostname, status: s?.status || local, checked: !!s, hasAddress: true, acceptsAgents: false };
    });
    const accepting = await agentsApps({ home, transport, timeoutMs });
    if (json) {
        out(JSON.stringify([...apps, ...accepting]));
        return EXIT.OK;
    }
    if (!apps.length && !accepting.length)
        out('No apps on this machine. Create one with asyx app create <name>.');
    for (const a of apps)
        out(`${a.name}  ${a.hostname || '-'}  ${a.appId}  ${a.status}`);
    for (const a of accepting)
        out(`${a.name ?? '-'}  accepts agents${a.own ? ', your own' : ''}  ${a.appId}  ${a.state === 'made' ? 'made' : 'not finished'}  ${KEY_WORDS[a.key_storage]}`);
    if (apps.length && !rec.checked)
        out(rec.reason === 'no_device' ? '(states as last known here: this computer is not set up, so the service was not asked)' : `(states as last known here: the service could not be asked${rec.reason && rec.reason !== 'unreachable' ? ` (${rec.reason})` : ''})`);
    return EXIT.OK;
}
export function cmdAppForget(args, { home = os.homedir(), out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error || o.rest.length !== 1) {
        err('Usage: asyx app forget <name>');
        return EXIT.USAGE;
    }
    const app = findLocalApp(o.rest[0].trim().toLowerCase(), home);
    if (!app) {
        err(`No app named ${o.rest[0]} on this machine. asyx app list shows the apps kept here.`);
        return EXIT.FAILED;
    }
    rmSync(app.dir, { recursive: true, force: true });
    out(`Removed ${app.name}'s credentials from this machine (${app.dir}).${app.status === 'active' ? ' The app still exists on your account; delete it in the console to stop it everywhere.' : ''}`);
    return EXIT.OK;
}
export async function explainAppFailure(appId, { home = os.homedir(), credentials = deviceCredentials, status = defaultStatus, err = console.error } = {}) {
    const app = localApps(home).find((a) => a.appId === appId);
    if (!app)
        return false;
    const rec = await reconcileApps({ home, credentials, status, quiet: true });
    const line = stoppedAppLine(app.name, rec.states[appId]);
    if (line) {
        err(`❌ ${line}`);
        return true;
    }
    return false;
}
export function appIdForTunnel(name, home = os.homedir()) {
    const app = findLocalApp(String(name || '').trim().toLowerCase(), home);
    return app && app.status === 'active' ? app.appId : null;
}
export function appRefusalForTunnel(name, home = os.homedir()) {
    const app = findLocalApp(String(name || '').trim().toLowerCase(), home);
    if (!app)
        return `No app named ${name || ''} on this machine. asyx app list shows the apps kept here.`;
    if (app.status === 'revoked')
        return stoppedAppLine(app.name, { status: 'revoked', revokedAt: app.revokedAt, address: app.address });
    if (app.status !== 'active')
        return `App ${app.name} was not fully created. Run asyx app create ${app.name} again.`;
    return null;
}
const AGENTS_USAGE = 'Usage: asyx app create --ref <id> --accepts-agents [--name <name>] [--key file|chip] [--json]\n       asyx app create --ref <id> --accepts-agents --own --name <name> [--key file|chip] [--json]\n       asyx app remove --app <id> [--json]\n       asyx app renew <id> [--key file|chip] [--json]\n       asyx app rekey <id> [--key file|chip] [--json]';
const APPS_PAGE = 'https://www.asyx.ai/console/apps';
const EXPORT_REFUSED = (app) => `The app ${app.name ? `${app.name} (${app.appId})` : app.appId} accepts agents, so it cannot be exported: its key stays on the computer it was made on.`;
async function agentsApps({ home, transport, timeoutMs }) {
    if (!keptApps(home).some((a) => a.acceptsAgents === true))
        return [];
    const { listApps } = await import('@asyx/agent');
    try {
        return (await listApps({ home, transport, timeoutMs })).map(({ id, name, ref, state, hasAddress, acceptsAgents, own }) => ({ appId: id, name, ref, state, hasAddress, acceptsAgents, ...(own ? { own } : {}), key_storage: keyStorageOf(path.join(appsDir(home), id)) }));
    }
    catch {
        return [];
    }
}
export async function cmdAppCreateAccepting(args, { home = os.homedir(), transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error, terminal, openImpl } = {}) {
    const own = args.includes('--own');
    const o = parseOptions(args.filter((a) => a !== '--accepts-agents' && a !== '--own'), ['ref', 'name', 'key']);
    if (!o.error && !o.ref)
        o.error = "--ref is needed: the program's own id for this installation";
    if (!o.error && own && !o.name?.trim())
        o.error = '--own needs --name: the name of your app';
    if (!o.error)
        o.error = wrongKeyWord(o);
    if (o.error) {
        err(`${o.error}\n${AGENTS_USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { createApp } = await import('@asyx/agent');
    try {
        const app = await createApp({ ref: o.ref, name: o.name, acceptsAgents: true, ...(own ? { own: true } : {}), ...(o.key === undefined ? {} : { key: o.key }), home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, appId: app.id, ref: app.ref, name: app.name, ...(app.own ? { own: true } : {}), computerId: app.computerId, dir: app.dir, key_storage: keyStorageOf(app.dir), agents: app.agents, repeated: app.repeated === true }));
        else {
            out(`${app.repeated ? `${thisApp(app.own)} was made already` : 'App created'}: ${app.name} (${app.id}). ${app.own ? 'It is an app of your own that accepts agents.' : 'It accepts agents.'}\nIts key and certificate: ${app.dir} (only on this computer)`);
            out(keyStorageOf(app.dir) === 'enclave' ? here("Its key is in this Mac's Secure Enclave.") : 'Its key is in a file.');
            if (app.agents.length)
                out(`Agents that belong to it: ${app.agents.join(', ')}`);
        }
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err, terminal, openImpl }, true);
    }
}
export async function cmdAppRemove(args, { home = os.homedir(), transport, timeoutMs, out = console.log, err = console.error, terminal, openImpl } = {}) {
    const o = parseOptions(args, ['app']);
    if (!o.error && !o.app)
        o.error = '--app is needed: asyx app list shows the ids';
    if (o.error) {
        err(`${o.error}\n${AGENTS_USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const addressed = localApps(home).find((a) => a.appId === o.app);
    if (addressed) {
        const message = `The app ${addressed.name} has an address, so it is removed in the Asyx console, under Apps: ${APPS_PAGE}`;
        if (o.json)
            out(JSON.stringify({ ok: false, error: 'app_has_address', message, appId: o.app }));
        else
            err(message);
        return EXIT.FAILED;
    }
    const { removeApp } = await import('@asyx/agent');
    const kept = agentsApp(o.app, home);
    const keyStorage = kept ? keyStorageOf(kept.dir) : undefined;
    try {
        const r = await removeApp(o.app, { home, transport, ...(timeoutMs ? { timeoutMs } : {}) });
        if (o.json)
            out(JSON.stringify({ ok: true, appId: r.id, name: r.name, ...(r.own ? { own: true } : {}), state: 'removed', agentsRemoved: r.agentsRemoved ?? 0, ...(keyStorage ? { key_storage: keyStorage } : {}) }));
        else
            out(`The app ${r.name ? `${r.name} (${r.id})` : r.id} was removed${r.own ? '. No agent belonged to it' : `, with ${r.agentsRemoved === 1 ? 'its 1 agent' : `its ${r.agentsRemoved ?? 0} agents`}`}. Its key and certificate are removed from this computer.`);
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err, terminal, openImpl }, true);
    }
}
export default async function cmdApp(argv, opts) {
    const [sub, ...rest] = argv;
    if (sub === 'create' && rest.includes('--accepts-agents'))
        return cmdAppCreateAccepting(rest, opts);
    if (sub === 'create')
        return cmdAppCreate(rest, opts);
    if (sub === 'export')
        return cmdAppExport(rest, opts);
    if (sub === 'list')
        return cmdAppList(rest, opts);
    if (sub === 'forget')
        return cmdAppForget(rest, opts);
    if (sub === 'remove')
        return cmdAppRemove(rest, opts);
    if (sub === 'renew' || sub === 'rekey')
        return cmdNewCertificate('app', sub, AGENTS_USAGE, rest, opts);
    (opts?.err || console.error)('Usage: asyx app create <name> | asyx app export <name> | asyx app list | asyx app forget <name> | asyx app remove --app <id> | asyx app renew <id> [--key file|chip] | asyx app rekey <id> [--key file|chip]');
    return EXIT.USAGE;
}
const json = (obj) => JSON.stringify(obj, null, 2) + '\n';
const writeJson = (p, obj) => writeSafely(p, json(obj));
const locked = (home, write) => withFolderLock(write, { dir: asyxFolder(home) });
export { CA_URL };
