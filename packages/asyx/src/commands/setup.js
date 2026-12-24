import open from 'open';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { ensureKeyAndCsr } from '../lib/csr.js';
import { loadOrCreateClientId } from '../lib/device.js';
import { parseSetupArgs, approvalUrl, checkName, describeAnswer, setupCode, EXIT } from '../lib/naming.js';
const CONSOLE_URL = process.env.ASYX_CONSOLE_URL || 'https://www.asyx.ai/console/devices';
const STS_URL = process.env.ASYX_STS_URL || 'https://www.asyx.ai/www/sts';
const APPROVAL_DEADLINE_MS = Number(process.env.ASYX_SETUP_TIMEOUT_MS || 10 * 60_000);
function randHex(bytes = 16) {
    return crypto.randomBytes(bytes).toString('hex');
}
function isJsonResponse(res) {
    const ct = res.headers.get('content-type') || '';
    return ct.toLowerCase().includes('application/json');
}
export async function runSetup(argv = [], deps = {}) {
    const { fetchImpl = fetch, openImpl = open, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), stdout = (s) => process.stdout.write(s + '\n'), stderr = (s) => process.stderr.write(s + '\n'), clientIdImpl = loadOrCreateClientId, csrImpl = ensureKeyAndCsr, writeFiles = writeCertificateFiles, deadlineMs = APPROVAL_DEADLINE_MS, } = deps;
    const opts = parseSetupArgs(argv);
    const say = (s) => (opts.json ? stderr(s) : stdout(s));
    const emit = (o) => { if (opts.json)
        stdout(JSON.stringify(o)); };
    const fail = (code, error, message) => {
        if (opts.json)
            emit({ event: 'error', error, message });
        else
            stderr(`❌ ${message}`);
        return code;
    };
    if (opts.error)
        return fail(EXIT.USAGE, 'usage', `${opts.error}\nUsage: asyx setup [--hostname <name> | --random | --address <name>] [--onty] [--json]`);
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
    const ticket = randHex(16);
    const url = approvalUrl(CONSOLE_URL, { clientId, ticket, hostname: opts.hostname, random: opts.random, address: opts.address, onty: opts.onty });
    const code = setupCode(ticket);
    emit({ event: 'approval_required', url, code, clientId, expiresInSeconds: Math.round(deadlineMs / 1000) });
    say('Approve this device in your browser:');
    say(`  ${url}`);
    say(`The page will ask for this code: ${code}`);
    say('Only approve it if you started this setup yourself.');
    try {
        await openImpl(url);
    }
    catch { }
    say('⏳ Waiting for approval…');
    const { csrPem } = await csrImpl(clientId);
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
                body: JSON.stringify({ ticket, clientId, csrPem }),
            });
        }
        catch {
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
    await writeFiles(clientId, issued);
    const hostname = issued.identity?.hostname || null;
    emit({ event: 'enrolled', clientId, hostname });
    say('✅ Certificate issued and stored.');
    if (hostname)
        say(`   Hostname: ${hostname}`);
    return EXIT.OK;
}
async function writeCertificateFiles(clientId, issued) {
    const dir = path.join(os.homedir(), '.asyx', 'certs', clientId);
    const manifest = { clientId, endpoint: issued.endpoint, region: issued.region, issuedAt: Date.now(), hostname: issued.identity?.hostname || undefined };
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    withFolderLock(() => {
        writeSafely(path.join(dir, 'AmazonRootCA1.pem'), issued.caPem, { mode: 0o644 });
        writeSafely(path.join(dir, 'device.pem.crt'), issued.certPem);
        writeSafely(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    });
}
export default async function cmdSetup(argv = process.argv.slice(2)) {
    const code = await runSetup(argv);
    process.exit(code);
}
