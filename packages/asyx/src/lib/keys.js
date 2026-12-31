import * as fs from 'node:fs';
import * as tls from 'node:tls';
import * as nodeCrypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { here } from './key-storage.js';
import { holdTls, holdConnection, connectionOf, secureContextOf } from '#tunnel-core/keys.js';
const KEY = 'private.pem.key';
const CERT = 'device.pem.crt';
const CA = 'AmazonRootCA1.pem';
const REF = 'enclave-key.ref';
export function keyPlace(id, dir) {
    if (!dir || keysInFilesOnly())
        return 'file';
    if (fs.existsSync(path.join(dir, KEY)))
        return 'file';
    return fs.existsSync(path.join(dir, REF)) ? 'enclave' : 'file';
}
function keyFile(dir) {
    const place = keyPlace(path.basename(dir), dir);
    if (place !== 'file')
        throw new Error(`keys: no way to reach a key kept in ${place}`);
    return path.join(dir, KEY);
}
export function keyStorageOf(dir) {
    return keyPlace(path.basename(dir), dir);
}
export function keptInChip(dir) {
    return !fs.existsSync(path.join(dir, KEY)) && [REF, 'enclave-key.pub'].some((name) => fs.existsSync(path.join(dir, name)));
}
export function identityFiles(dir) {
    if (keyPlace(path.basename(dir), dir) === 'enclave')
        return { caPath: path.join(dir, CA), certPath: path.join(dir, CERT), keyRef: path.join(dir, REF) };
    return { caPath: path.join(dir, CA), certPath: path.join(dir, CERT), keyPath: keyFile(dir) };
}
const FORM = 1;
export const KEY_SAYS = Object.freeze({
    key_try_again: here("The Mac's chip does not answer now: try again."),
    key_run_setup: here('This key does not work on this Mac: run asyx setup.'),
    key_reinstall_asyx: 'The asyx key helper is missing, does not start or is too old: install asyx again.',
});
export class KeyError extends Error {
    constructor(code, helperCode, why) {
        super(KEY_SAYS[code]);
        this.name = 'KeyError';
        this.code = code;
        this.helperCode = helperCode;
        if (why)
            this.why = why;
    }
}
function keyErrorOf(answer) {
    const code = answer.code === 'try_again' || answer.code === 'unreachable' ? 'key_try_again' : answer.code === 'install_again' ? 'key_reinstall_asyx' : 'key_run_setup';
    const error = new KeyError(code, answer.code, answer.say);
    if (answer.certificate)
        error.certificate = answer.certificate;
    return error;
}
export function keysInFilesOnly(env = process.env) {
    return String(env.ASYX_KEYS ?? '').trim() === 'file';
}
export const HELPER_PACKAGE = '@asyx/keys-darwin-arm64';
export const helperPackageFor = (platform = process.platform, arch = process.arch) => (platform === 'win32' ? `@asyx/keys-win32-${arch}` : HELPER_PACKAGE);
const helperFile = (platform) => (platform === 'win32' ? 'asyx-keys.exe' : 'asyx-keys');
export const HELPER_RECORD = 'keys-helper.json';
const ASYX_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const archiveHelperOf = (from, platform = process.platform) => path.resolve(from, '..', '..', '..', 'libexec', helperFile(platform));
const inArchive = (from, platform = process.platform) => (platform !== 'win32' || path.basename(path.resolve(from, '..', '..')) === 'lib') && fs.existsSync(archiveHelperOf(from, platform));
export function npmHelperPath(from = ASYX_ROOT, platform = process.platform, arch = process.arch) {
    if (platform === 'win32')
        return [path.join(from, 'node_modules'), path.dirname(from)].map((d) => path.join(d, ...helperPackageFor(platform, arch).split('/'), 'libexec', helperFile(platform))).find((f) => fs.existsSync(f)) ?? null;
    let pj;
    try {
        pj = createRequire(path.join(from, 'package.json')).resolve(`${helperPackageFor(platform, arch)}/package.json`);
    }
    catch {
        return null;
    }
    const file = path.join(path.dirname(pj), 'libexec', helperFile(platform));
    return fs.existsSync(file) ? file : null;
}
export function helperPath(env = process.env, home = os.homedir(), from = ASYX_ROOT, platform = process.platform, arch = process.arch) {
    if (env.ASYX_KEYS_HELPER)
        return env.ASYX_KEYS_HELPER;
    if (inArchive(from, platform))
        return archiveHelperOf(from, platform);
    const npm = npmHelperPath(from, platform, arch);
    if (npm)
        return npm;
    const runtime = platform === 'win32' ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'asyx-runtime') : path.join(home, '.asyx-runtime');
    let current = null;
    try {
        current = fs.readFileSync(path.join(runtime, 'current'), 'utf8').trim();
    }
    catch { }
    if (!current || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(current))
        return null;
    const installed = path.join(runtime, 'versions', current, 'libexec', helperFile(platform));
    return fs.existsSync(installed) ? installed : null;
}
export function recordHelper({ folder = configFolder(), from = ASYX_ROOT, platform = process.platform, arch = process.arch } = {}) {
    if (inArchive(from, platform))
        return null;
    const file = npmHelperPath(from, platform, arch);
    if (!file || !fs.existsSync(folder))
        return null;
    const record = path.join(folder, HELPER_RECORD);
    let was = null;
    try {
        was = JSON.parse(fs.readFileSync(record, 'utf8')).helper;
    }
    catch { }
    if (was !== file)
        writeSafely(record, `${JSON.stringify({ helper: file })}\n`);
    return file;
}
const configFolder = () => process.env.ASYX_CONFIG_DIR?.trim() || path.join(os.homedir(), '.asyx');
export function usesHelper(env = process.env, platform = process.platform) {
    return !keysInFilesOnly(env) && (platform === 'darwin' || platform === 'win32' || Boolean(env.ASYX_KEYS_HELPER));
}
function whereIs(dir) {
    return { folder: path.dirname(path.dirname(dir)), identity: `${path.basename(path.dirname(dir))}/${path.basename(dir)}` };
}
function startHelper(folder) {
    const file = helperPath();
    if (!file)
        throw new KeyError('key_reinstall_asyx', 'install_again', 'no helper beside this asyx');
    return spawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ASYX_CONFIG_DIR: folder } });
}
function linesOf(child, onLine, onRest) {
    let buffered = Buffer.alloc(0);
    const onData = (chunk) => {
        buffered = Buffer.concat([buffered, chunk]);
        for (let at = buffered.indexOf(10); at !== -1; at = buffered.indexOf(10)) {
            const line = buffered.subarray(0, at).toString('utf8');
            buffered = buffered.subarray(at + 1);
            let answer;
            try {
                answer = JSON.parse(line);
            }
            catch {
                answer = { ok: false, code: 'bad_message', say: line };
            }
            if (onLine(answer) === 'take') {
                child.stdout.removeListener('data', onData);
                onRest?.(buffered);
                return;
            }
        }
    };
    child.stdout.on('data', onData);
}
const speaksForm = (answer) => answer.ok === true && Array.isArray(answer.forms) && answer.forms.includes(FORM);
export function askHelper(dir, requests = [], { timeoutMs = 60_000 } = {}) {
    const { folder, identity } = whereIs(dir);
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = startHelper(folder);
        }
        catch (e) {
            reject(e);
            return;
        }
        const got = [];
        let done = false;
        let why = '';
        const finish = (err) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            try {
                child.kill();
            }
            catch { }
            if (err)
                reject(err);
            else
                resolve({ hello: got[0], answers: got.slice(1) });
        };
        const timer = setTimeout(() => finish(got.length ? new KeyError('key_try_again', 'try_again', 'the helper did not answer') : new KeyError('key_reinstall_asyx', 'install_again', 'the helper did not answer hello')), timeoutMs);
        child.on('error', (e) => finish(new KeyError('key_reinstall_asyx', 'install_again', e.message)));
        child.stderr.on('data', (c) => { why += c; });
        child.stdin.on('error', () => { });
        linesOf(child, (answer) => {
            if (got.length === 0 && !speaksForm(answer))
                return void finish(new KeyError('key_reinstall_asyx', 'install_again', answer.say || 'the helper does not speak message form 1'));
            got.push(answer);
            if (got.length === requests.length + 1)
                finish();
            return null;
        });
        child.on('close', () => finish(got.length ? new KeyError('key_run_setup', 'run_setup', why.trim() || 'the helper ended') : new KeyError('key_reinstall_asyx', 'install_again', why.trim() || 'the helper ended before its hello answer')));
        const lines = [{ form: FORM, id: 0, op: 'hello' }, ...requests.map((r, i) => ({ form: FORM, id: i + 1, identity, ...r }))];
        child.stdin.end(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    });
}
export async function chipKeys(dir, { timeoutMs = 10_000 } = {}) {
    if (!usesHelper())
        return { keys: 'file', why: 'ASYX_KEYS=file' };
    try {
        const { hello } = await askHelper(dir, [], { timeoutMs });
        return { keys: hello.keys === 'enclave' ? 'enclave' : 'file' };
    }
    catch (e) {
        return { keys: 'file', error: e };
    }
}
export async function chipKeyAndRequest(id, dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { answers: [made, request] } = await askHelper(dir, [{ op: 'make' }, { op: 'csr', name: id }]);
    if (!made.ok)
        throw keyErrorOf(made);
    if (!request.ok)
        throw keyErrorOf(request);
    return { keyRef: path.join(dir, REF), csrPem: request.csr };
}
export function helperConnection(dir, host, port = 443) {
    const { folder, identity } = whereIs(dir);
    let child = null;
    let ready = false;
    const waiting = [];
    const stream = new Duplex({
        allowHalfOpen: false,
        write(chunk, encoding, callback) { if (ready)
            child.stdin.write(chunk, callback);
        else
            waiting.push([chunk, callback]); },
        final(callback) { if (child)
            child.stdin.end(); callback(); },
        read() { if (ready)
            child.stdout.resume(); },
        destroy(err, callback) { try {
            child?.kill();
        }
        catch { } callback(err); },
    });
    try {
        child = startHelper(folder);
    }
    catch (e) {
        process.nextTick(() => stream.destroy(e));
        return stream;
    }
    let hello = false;
    let why = '';
    child.on('error', (e) => stream.destroy(new KeyError('key_reinstall_asyx', 'install_again', e.message)));
    child.stdin.on('error', (e) => { if (!stream.destroyed)
        stream.destroy(e); });
    child.stderr.on('data', (c) => { why += c; });
    const onLine = (answer) => {
        if (!hello) {
            hello = true;
            if (!speaksForm(answer))
                stream.destroy(new KeyError('key_reinstall_asyx', 'install_again', answer.say || 'the helper does not speak message form 1'));
            return null;
        }
        if (!answer.ok) {
            stream.destroy(keyErrorOf(answer));
            return null;
        }
        ready = true;
        child.stdout.on('data', (chunk) => { if (!stream.push(chunk))
            child.stdout.pause(); });
        child.stdout.on('end', () => stream.push(null));
        for (const [chunk, callback] of waiting.splice(0))
            child.stdin.write(chunk, callback);
        process.nextTick(() => stream.emit('secureConnect'));
        return 'take';
    };
    linesOf(child, onLine, (rest) => { if (rest.length && !stream.push(rest))
        child.stdout.pause(); });
    child.on('close', () => {
        if (stream.destroyed)
            return;
        if (ready) {
            setImmediate(() => { if (!stream.destroyed)
                stream.destroy(); });
            return;
        }
        stream.destroy(hello ? new KeyError('key_run_setup', 'run_setup', why.trim() || 'the helper ended') : new KeyError('key_reinstall_asyx', 'install_again', why.trim() || 'the helper ended before its hello answer'));
    });
    child.stdin.write(JSON.stringify({ form: FORM, id: 1, op: 'hello' }) + '\n');
    child.stdin.write(JSON.stringify({ form: FORM, id: 2, op: 'connect', identity, host, port }) + '\n');
    return stream;
}
const asyxOf = (dir) => path.dirname(path.dirname(dir));
function oldPlace(dir, suffix = '') {
    const when = new Date().toISOString().replace(/[:.]/g, '-');
    return path.join(asyxOf(dir), 'old', 'computer', `${when}${suffix}`);
}
function moveAll(names, from, to) {
    return withFolderLock(() => {
        const there = names.filter((n) => fs.existsSync(path.join(from, n)));
        if (!there.length)
            return null;
        fs.mkdirSync(to, { recursive: true, mode: 0o700 });
        for (const n of there)
            fs.renameSync(path.join(from, n), path.join(to, n));
        return to;
    }, { dir: asyxOf(from) });
}
export function chipStaging(dir) {
    const staging = `${dir}.next`;
    withFolderLock(() => {
        if (fs.existsSync(staging)) {
            const to = oldPlace(dir, '-unfinished');
            fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
            fs.renameSync(staging, to);
        }
        fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    }, { dir: asyxOf(dir) });
    return staging;
}
export function takeChipKey(dir, staging) {
    const old = moveAll([KEY, REF, CERT, CA, 'manifest.json', 'device.csr.pem'], dir, oldPlace(dir));
    moveAll([REF, CERT, CA, 'manifest.json'], staging, dir);
    try {
        fs.rmdirSync(staging);
    }
    catch { }
    return old;
}
export function setChipKeyAside(dir) {
    return fs.existsSync(path.join(dir, KEY)) ? moveAll([REF], dir, oldPlace(dir)) : null;
}
function tlsValues(identity) {
    return { ca: fs.readFileSync(identity.caPath), cert: fs.readFileSync(identity.certPath), key: fs.readFileSync(identity.keyPath) };
}
export function credentialsFor(cfg) {
    if (cfg.keyRef) {
        const dir = path.dirname(cfg.certPath);
        return { endpoint: cfg.endpoint, clientId: cfg.clientId, tls: holdConnection(() => helperConnection(dir, cfg.endpoint), cfg.clientId) };
    }
    return { endpoint: cfg.endpoint, clientId: cfg.clientId, tls: holdTls({ ...tlsValues(cfg), clientId: cfg.clientId }) };
}
export function connectionMaker(credentials) {
    return credentials.tls ? connectionOf(credentials) : undefined;
}
export function tlsOptions(credentials) {
    if (credentials.tls)
        return secureContextOf(credentials.tls);
    return { ca: credentials.ca, cert: credentials.cert, key: credentials.key };
}
export const brokerTls = Object.freeze({
    connection(cfg) {
        if (keyPlace(path.basename(cfg.dir), cfg.dir) !== 'enclave')
            return undefined;
        return helperConnection(cfg.dir, cfg.endpoint);
    },
    secureContext(cfg) {
        const files = identityFiles(cfg.dir);
        for (const p of Object.values(files))
            if (!fs.existsSync(p))
                throw new Error(`missing file: ${p}`);
        return tls.createSecureContext(tlsValues(files));
    },
});
export function copyForExport(dir) {
    return fs.readFileSync(keyFile(dir), 'utf8');
}
export function writeKeyFile(dir, keyPem) {
    writeSafely(keyFile(dir), keyPem);
}
const ALG = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
function bufferToPem(arrayBuffer, header) {
    const chunks = Buffer.from(arrayBuffer).toString('base64').match(/.{1,64}/g) || [];
    return [`-----BEGIN ${header}-----`, ...chunks, `-----END ${header}-----`].join('\n') + '\n';
}
function pemToBuffer(pem) {
    const base64 = pem.replace(/-----BEGIN [\s\S]+?-----/, '').replace(/-----END [\s\S]+?-----/, '').replace(/\s/g, '');
    const buffer = Buffer.from(base64, 'base64');
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}
async function importPrivateKey(pkcs8Bytes) {
    const crypto = nodeCrypto.webcrypto;
    const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8Bytes, ALG, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', privateKey);
    const publicKey = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: jwk.alg, key_ops: ['verify'] }, ALG, true, ['verify']);
    return { privateKey, publicKey };
}
export async function keyAndRequest(id, dir, lock) {
    const crypto = nodeCrypto.webcrypto;
    const { cryptoProvider, Pkcs10CertificateRequestGenerator } = await import('@peculiar/x509');
    cryptoProvider.set(crypto);
    const keyPath = fs.existsSync(path.join(dir, REF)) && !fs.existsSync(path.join(dir, KEY)) ? path.join(dir, KEY) : keyFile(dir);
    let keyPair;
    let made = false;
    if (!fs.existsSync(keyPath)) {
        keyPair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
        const pkcs8Pem = bufferToPem(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey), 'PRIVATE KEY');
        const pkcs1Pem = nodeCrypto.createPrivateKey({ key: pkcs8Pem, format: 'pem' }).export({ type: 'pkcs1', format: 'pem' });
        made = withFolderLock(() => {
            if (fs.existsSync(keyPath))
                return false;
            writeSafely(keyPath, pkcs1Pem);
            return true;
        }, lock);
    }
    if (!made) {
        const keyPem = await fs.promises.readFile(keyPath, 'utf8');
        const nodePrivateKey = nodeCrypto.createPrivateKey({ key: keyPem, format: 'pem' });
        let pkcs8Bytes;
        if (keyPem.includes('BEGIN RSA PRIVATE KEY')) {
            pkcs8Bytes = pemToBuffer(nodePrivateKey.export({ type: 'pkcs8', format: 'pem' }));
        }
        else {
            pkcs8Bytes = pemToBuffer(keyPem);
            const pkcs1Pem = nodePrivateKey.export({ type: 'pkcs1', format: 'pem' });
            withFolderLock(() => writeSafely(keyPath, pkcs1Pem), lock);
        }
        keyPair = await importPrivateKey(pkcs8Bytes);
    }
    const csr = await Pkcs10CertificateRequestGenerator.create({ name: `CN=${id}, O=Asyx`, keys: keyPair, signingAlgorithm: ALG });
    return { keyPath, csrPem: csr.toString('pem') };
}
