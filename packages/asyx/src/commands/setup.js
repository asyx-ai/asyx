import { clockLine } from '../lib/clock-words.js';
import { codeInWords, openPage } from '../lib/approval-page.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { ensureKeyAndCsr } from '../lib/csr.js';
import { loadOrCreateClientId } from '../lib/device.js';
import { here, withKeyStorage } from '../lib/key-storage.js';
import { chipKeys, chipKeyAndRequest, chipStaging, takeChipKey, setChipKeyAside, keysInFilesOnly, keyStorageOf, KEY_SAYS, recordHelper } from '../lib/keys.js';
import { appsInChip } from './app.js';
import { endWith } from '../lib/end.js';
import { openTunnels, firstConnection } from '../lib/computer-key.js';
import { parseSetupArgs, approvalUrl, checkName, describeAnswer, setupCode, EXIT } from '../lib/naming.js';
const CONSOLE_URL = process.env.ASYX_CONSOLE_URL || 'https://www.asyx.ai/console/devices';
const STS_URL = process.env.ASYX_STS_URL || 'https://www.asyx.ai/www/sts';
const APPROVAL_DEADLINE_MS = Number(process.env.ASYX_SETUP_TIMEOUT_MS || 10 * 60_000);
const USAGE = 'Usage: asyx setup [--hostname <name> | --random | --address <name>] [--onty] [--yes] [--json] [--no-open]';
const IN_A_FILE = here("This Mac's chip did not make the key, so it is kept in a file; the next asyx setup tries the chip again.");
async function askTerminal(question) {
    const { createInterface } = await import('node:readline/promises');
    const io = createInterface({ input: process.stdin, output: process.stderr });
    try {
        return await Promise.race([io.question(question), new Promise((ok) => { io.once('close', () => ok(null)); })]);
    }
    finally {
        io.close();
    }
}
function randHex(bytes = 16) {
    return crypto.randomBytes(bytes).toString('hex');
}
function isJsonResponse(res) {
    const ct = res.headers.get('content-type') || '';
    return ct.toLowerCase().includes('application/json');
}
export async function runSetup(argv = [], deps = {}) {
    const { fetchImpl = fetch, openImpl, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), stdout = (s) => process.stdout.write(s + '\n'), stderr = (s) => process.stderr.write(s + '\n'), clientIdImpl = loadOrCreateClientId, csrImpl = ensureKeyAndCsr, writeFiles = writeCertificateFiles, deadlineMs = APPROVAL_DEADLINE_MS, system = `${process.platform}-${process.arch}`, getOnty = async (args, io) => (await import('./get.js')).default(args, io), home = os.homedir(), chipKeysImpl = chipKeys, chipKeyImpl = chipKeyAndRequest, tunnelsImpl = () => openTunnels({ home }), firstConnectionImpl = firstConnection, askImpl = askTerminal, interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY), onMac = process.platform === 'darwin' || process.platform === 'win32', agentKeysImpl = async (o) => (await import('@asyx/agent')).newKeysForAgents(o), appKeysImpl = async (o) => (await import('@asyx/agent')).newKeysForApps(o), recordHelperImpl = recordHelper, } = deps;
    const opts = parseSetupArgs(argv);
    const say = (s) => (opts.json ? stderr(s) : stdout(s));
    const emit = (o) => { if (opts.json)
        stdout(JSON.stringify(o)); };
    const fail = (code, error, message, more = {}) => {
        if (opts.json)
            emit({ event: 'error', error, message, ...more });
        else
            stderr(`❌ ${message}`);
        return code;
    };
    if (opts.error)
        return fail(EXIT.USAGE, 'usage', `${opts.error}\n${USAGE}`);
    const newAgentKeys = async () => {
        if (!onMac || keysInFilesOnly())
            return;
        let done;
        try {
            done = await agentKeysImpl({ home });
        }
        catch (e) {
            say(`The agents' keys were not checked: ${e?.message || e}`);
            return;
        }
        if (!done.length)
            return;
        emit({ event: 'agent_keys', agents: done.map((a) => (a.error ? { agentId: a.id, error: a.error.code } : { agentId: a.id, key_storage: keyStorageOf(a.dir) })) });
        for (const line of agentKeyLines(done))
            say(line);
    };
    const newAppKeys = async () => {
        if (!onMac)
            return;
        let done;
        try {
            done = keysInFilesOnly() ? appsInChip(home, clientId).map((a) => ({ id: a.appId, dir: a.dir, error: { code: 'chip_not_available' } })) : await appKeysImpl({ home });
        }
        catch (e) {
            say(`The keys of the apps that accept agents were not checked: ${e?.message || e}`);
            return;
        }
        if (!done.length)
            return;
        emit({ event: 'app_keys', apps: done.map((a) => (a.error ? { appId: a.id, error: a.error.code, ...(a.error.code === 'chip_not_available' ? { command: inAFile(a.id) } : {}) } : { appId: a.id, key_storage: keyStorageOf(a.dir) })) });
        for (const line of appKeyLines(done))
            say(line);
    };
    const clientId = clientIdImpl();
    if (!/^cli_[A-F0-9]{12}$/.test(clientId))
        return fail(EXIT.FAILED, 'invalid_client_id', 'Invalid clientId format (expected cli_[A-F0-9]{12})');
    if (opts.hostname) {
        try {
            const answer = await checkName(opts.hostname, { fetchImpl });
            if (answer.status !== 'available') {
                if (opts.json)
                    emit({ event: 'error', error: answer.status, hostname: answer.hostname, suggestions: answer.suggestions || [] });
                else
                    stderr(`❌ ${describeAnswer(answer)}`);
                return EXIT.NAME_UNAVAILABLE;
            }
        }
        catch (e) {
            say(`⚠️  Could not check the name first (${e.message}); the approval page will check it.`);
        }
    }
    const keyDir = path.join(home, '.asyx', 'certs', clientId);
    const chip = keysInFilesOnly() ? { keys: 'file' } : await chipKeysImpl(keyDir);
    if (await fs.stat(path.join(keyDir, 'device.pem.crt')).then(() => true, () => false)) {
        const tunnels = await tunnelsImpl();
        if (tunnels.length) {
            const named = tunnels.map((t) => `  ${t.command} (process ${t.pid})`);
            const what = `Tunnels of this Computer are open:\n${named.join('\n')}\nasyx setup gives this Computer a new key and certificate, and the open tunnels stop.`;
            if (opts.yes)
                say(`${what}\nGoing on (--yes).`);
            else if (opts.json || !interactive)
                return fail(EXIT.FAILED, 'tunnels_open', `${what}\nStop them first, or run asyx setup --yes to go on.`, { tunnels });
            else {
                stderr(what);
                const answer = await askImpl('Go on? [y/N] ');
                if (!/^y(es)?$/i.test(answer?.trim() ?? ''))
                    return fail(EXIT.FAILED, 'declined', 'Nothing was changed.');
            }
        }
    }
    const ticket = randHex(16);
    const url = approvalUrl(CONSOLE_URL, { clientId, ticket, hostname: opts.hostname, random: opts.random, address: opts.address, onty: opts.onty, system });
    const code = setupCode(ticket);
    emit({ event: 'approval_required', url, code, clientId, expiresInSeconds: Math.round(deadlineMs / 1000) });
    say('Approve this device in your browser:');
    say(`  ${url}`);
    say(codeInWords(code));
    say('Only approve it if you started this setup yourself.');
    if (!opts.noOpen)
        await openPage(url, openImpl);
    say('⏳ Waiting for approval…');
    let csrPem;
    let keyStorage = 'file';
    let staging = null;
    if (chip.keys === 'enclave') {
        try {
            staging = chipStaging(keyDir);
            ({ csrPem } = await chipKeyImpl(clientId, staging));
            keyStorage = 'enclave';
        }
        catch {
            await fs.rmdir(staging).catch(() => { });
            staging = null;
        }
    }
    if (keyStorage === 'file') {
        if (onMac && !keysInFilesOnly())
            say(IN_A_FILE);
        ({ csrPem } = await csrImpl(clientId, { dir: keyDir }));
    }
    const start = now();
    let attempt = 0;
    let issued = null;
    while (now() - start < deadlineMs) {
        attempt++;
        const backoff = Math.min(1000 + attempt * 250, 2000);
        let res;
        try {
            res = await fetchImpl(STS_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json', 'cache-control': 'no-store' },
                body: JSON.stringify(withKeyStorage({ ticket, clientId, csrPem }, keyStorage)),
            });
        }
        catch (e) {
            const clock = clockLine(e);
            if (clock)
                return fail(EXIT.FAILED, 'computer_clock_wrong', clock);
            await sleep(backoff);
            continue;
        }
        if (res.status === 202 || (res.ok && !isJsonResponse(res))) {
            await res.text().catch(() => undefined);
            await sleep(backoff);
            continue;
        }
        if (!res.ok) {
            if (res.status === 401 || res.status === 403)
                return fail(EXIT.FAILED, 'unauthorized', 'Please sign in at https://www.asyx.ai and run `asyx setup` again.');
            if (res.status === 404 || res.status === 410)
                return fail(EXIT.FAILED, 'expired', 'The approval expired. Run `asyx setup` again.');
            if (res.status === 409)
                return fail(EXIT.FAILED, 'csr_mismatch', "The certificate request didn't match this machine's identity. Run `asyx setup` again on the machine that opened the link.");
            let payload = '';
            try {
                payload = await res.text();
            }
            catch { }
            return fail(EXIT.FAILED, 'setup_failed', `Setup failed (HTTP ${res.status}) ${payload}`.trim());
        }
        try {
            issued = await res.json();
            break;
        }
        catch {
            await sleep(backoff);
        }
    }
    if (!issued)
        return fail(EXIT.FAILED, 'timeout', 'Nobody approved the device in time. Run `asyx setup` again.');
    if (keyStorage === 'enclave') {
        await writeFiles(clientId, issued, staging);
        try {
            await firstConnectionImpl({ dir: staging, endpoint: issued.endpoint, clientId });
        }
        catch (e) {
            const clock = clockLine(e, 'asyx setup');
            if (clock)
                return fail(EXIT.FAILED, 'computer_clock_wrong', clock);
            return fail(EXIT.FAILED, 'key_run_setup', `${KEY_SAYS.key_run_setup} (The new key did not connect: ${e?.message || e}.)`);
        }
        takeChipKey(keyDir, staging);
    }
    else {
        await writeFiles(clientId, issued, keyDir);
        setChipKeyAside(keyDir);
    }
    const hostname = issued.identity?.hostname || null;
    const ontyHint = issued.onty !== 'approved' && typeof issued.ontyHint === 'string' && issued.ontyHint ? issued.ontyHint : null;
    emit({ event: 'enrolled', clientId, hostname, key_storage: keyStorage, ...(ontyHint ? { ontyHint } : {}) });
    say('✅ Certificate issued and stored.');
    if (hostname)
        say(`   Hostname: ${hostname}`);
    try {
        recordHelperImpl({ folder: path.join(home, '.asyx') });
    }
    catch { }
    await newAgentKeys();
    await newAppKeys();
    if (issued.onty === 'approved' && !opts.onty) {
        say('Onty was approved for this computer. Installing it: asyx get onty');
        return getOnty(['onty', ...(opts.json ? ['--json'] : [])], { out: stdout, err: stderr, ...(opts.noOpen ? { noOpen: true } : {}) });
    }
    if (ontyHint)
        say(ontyHint);
    return EXIT.OK;
}
export function agentKeyLines(done) {
    return done.map((a) => (a.error ? `Agent ${a.id} did not get a new key: ${a.error.message}` : `Agent ${a.id} has a new key, ${a.dir && keyStorageOf(a.dir) === 'enclave' ? here("in this Mac's Secure Enclave") : 'in a file'}; its id is the same.`));
}
const inAFile = (appId) => `asyx app rekey ${appId} --key file`;
export function appKeyLines(done) {
    return done.map((a) => (a.error?.code === 'chip_not_available' ? `App ${a.id} did not get a new key: its key is kept in ${here("this Mac's chip")}, which cannot be used now. Run ${inAFile(a.id)} to give it one in a file, or asyx setup again when the chip works.`
        : a.error ? `App ${a.id} did not get a new key: ${a.error.message}` : `App ${a.id} has a new key, ${a.dir && keyStorageOf(a.dir) === 'enclave' ? here("in this Mac's Secure Enclave") : 'in a file'}; its id is the same.`));
}
async function writeCertificateFiles(clientId, issued, dir = path.join(os.homedir(), '.asyx', 'certs', clientId)) {
    const manifest = { clientId, endpoint: issued.endpoint, region: issued.region, issuedAt: Date.now(), hostname: issued.identity?.hostname || undefined };
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    withFolderLock(() => {
        writeSafely(path.join(dir, 'AmazonRootCA1.pem'), issued.caPem, { mode: 0o644 });
        writeSafely(path.join(dir, 'device.pem.crt'), issued.certPem);
        writeSafely(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    });
}
export default async function cmdSetup(argv = process.argv.slice(2)) {
    endWith(await runSetup(argv));
}
