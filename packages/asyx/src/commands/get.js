import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { writeSafely } from '@asyx/agent/folder';
import { EXIT } from '../lib/naming.js';
import { askAsComputer } from '../lib/agents-request.js';
import { HASH_RE, SignatureRefused, VERSION_RE, checkSignature, fileName, sha256, signatureName } from '../lib/onty-release.js';
import { ONTY_SIGNING_KEYS } from '../lib/onty-signing-keys.js';
import { parse } from './agent.js';
const USAGE = 'Usage: asyx get onty [--version <v>] [--out <folder>] [--agent <id>] [--accept-licence <hash>] [--json]\n       asyx get onty --guide [--version <v>] [--out <folder>] [--agent <id>] [--json]';
const AGENT_RE = /^agent_[0-9A-F]{12}$/;
class Failed extends Error {
    constructor(code, message, more = {}) { super(message); this.code = code; this.more = more; }
}
function read(argv) {
    const [what, ...rest] = argv;
    if (what !== 'onty')
        return { error: what ? `asyx get knows only onty, not ${what}` : 'say what to get: onty' };
    const guide = rest.includes('--guide');
    const o = parse(rest.filter((a) => a !== '--guide'), ['version', 'out', 'agent', 'accept-licence']);
    if (o.error)
        return o;
    if (o.version !== undefined && !VERSION_RE.test(o.version))
        return { error: '--version needs a version such as 1.2.3' };
    if (o.agent !== undefined && !AGENT_RE.test(o.agent))
        return { error: '--agent needs the id of an agent, such as agent_0A1B2C3D4E5F' };
    if (o['accept-licence'] !== undefined && !HASH_RE.test(o['accept-licence']))
        return { error: '--accept-licence needs the hash that asyx get onty printed with the licence' };
    if (guide && o['accept-licence'])
        return { error: 'the guide needs no licence acceptance' };
    return { ...o, kind: guide ? 'guide' : 'release' };
}
async function typed(question) {
    const io = createInterface({ input: process.stdin, output: process.stderr });
    try {
        return await io.question(question);
    }
    finally {
        io.close();
    }
}
async function download(url, fetchImpl) {
    if (!/^https:\/\//.test(url || ''))
        throw new Failed('bad_answer', 'Asyx gave an answer without a link. Try again.');
    try {
        const res = await fetchImpl(url);
        if (!res.ok)
            throw new Error(`HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
    }
    catch (e) {
        throw new Failed('download_failed', `The download did not finish (${e.cause?.code || e.message}). Nothing was kept. Run the same command again.`);
    }
}
const hashOf = (file) => { try {
    return sha256(fs.readFileSync(file));
}
catch (e) {
    if (e.code === 'ENOENT')
        return null;
    throw e;
} };
async function keep(data, o, { keys, fetchImpl, cwd }) {
    const signed = checkSignature(data.signature, { kind: o.kind, keys });
    const asked = o.version ?? data.version;
    if (signed.version !== asked)
        throw new SignatureRefused(`The signature is for version ${signed.version}, not for ${asked}.`);
    const dir = path.resolve(cwd, o.out ?? '.');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, fileName(o.kind, signed.version));
    const there = hashOf(target);
    if (there && there !== signed.sha256)
        throw new Failed('file_exists', `${target} is there already with other content. Nothing was changed. Move it away, or name another folder with --out.`);
    if (!there) {
        const bytes = await download(data.url, fetchImpl);
        if (sha256(bytes) !== signed.sha256)
            throw new SignatureRefused('The file is not the one that was signed.');
        writeSafely(target, bytes);
    }
    const signature = path.join(dir, signatureName(o.kind, signed.version));
    writeSafely(signature, data.signature);
    return { file: target, signature, version: signed.version, sha256: signed.sha256 };
}
async function planSentence() {
    try {
        const { computerStatus } = await import('@asyx/agent');
        const s = await computerStatus({ waitForAgentsMs: 0 });
        return s.ontyPlan === 'no' ? s.ontyPlanMessage : null;
    }
    catch {
        return null;
    }
}
export default async function cmdGet(argv, { ask = askAsComputer, keys = ONTY_SIGNING_KEYS, fetchImpl = fetch, cwd = process.cwd(), person = process.stdin.isTTY && process.stdout.isTTY, type = typed, noPlan = planSentence, out = console.log, err = console.error } = {}) {
    const o = read(argv);
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    const no = (code, message, more = {}) => {
        if (o.json)
            out(JSON.stringify({ ok: false, error: code, message, ...more }));
        else
            err(message);
        return EXIT.FAILED;
    };
    if (!Object.values(keys).some(Boolean))
        return no('no_signing_key', "This version of asyx cannot check Asyx's signature on Onty, so it downloads nothing. A later version can.");
    const request = (accept) => ask({ group: 'onty', op: 'get', message: { kind: o.kind, version: o.version, agentId: o.agent, acceptLicence: accept } });
    try {
        let data = await request(o['accept-licence']);
        if (data.error === 'licence_needed') {
            const { licence, version, newest } = data;
            if (typeof licence?.text !== 'string' || sha256(licence.text) !== licence.sha256)
                throw new Failed('bad_answer', 'Asyx gave a licence whose text does not fit its hash. Try again.');
            if (o.json)
                return no('licence_needed', data.message, { version, newest, licence });
            out(`${licence.text.trimEnd()}\n`);
            if (!person || o.agent) {
                err(`${data.message}\nThe licence is above; its hash is ${licence.sha256}.\nOnly the person whose account this is may accept it. Show it to them, and after their own yes run:\n  asyx get onty --version ${version}${o.agent ? ` --agent ${o.agent}` : ''}${o.out ? ` --out ${JSON.stringify(o.out)}` : ''} --accept-licence ${licence.sha256}${o.agent ? '' : '\nAn agent that runs it adds --agent and its own id.'}`);
                return EXIT.FAILED;
            }
            if ((await type(`${data.message}\nType yes to accept it for your account: `)).trim().toLowerCase() !== 'yes') {
                err('The licence was not accepted. Nothing was downloaded.');
                return EXIT.FAILED;
            }
            o.version = version;
            data = await request(licence.sha256);
        }
        if (!data.ok)
            return no(data.error || 'refused', data.message || 'Asyx refused the request.', data.newest ? { newest: data.newest } : {});
        if (!o.json)
            err(`Downloading ${o.kind === 'guide' ? "Onty's guide" : 'Onty'} ${data.version}…`);
        const kept = await keep(data, o, { keys, fetchImpl, cwd });
        if (o.json)
            out(JSON.stringify({ ok: true, kind: o.kind, ...kept, newest: data.newest }));
        else
            out(`${o.kind === 'guide' ? "Onty's guide" : 'Onty'} ${kept.version} is downloaded and signed by Asyx: ${kept.file}${data.newest !== kept.version ? `\nThe newest version is ${data.newest}.` : ''}`);
        return EXIT.OK;
    }
    catch (e) {
        if (e instanceof SignatureRefused)
            return no(e.code, `${e.message} Nothing was kept.`);
        if (e.code === 'agents_off') {
            const words = await noPlan();
            if (words)
                return no('no_onty_plan', words);
        }
        return no(e.code || 'failed', e.message, e.more);
    }
}
