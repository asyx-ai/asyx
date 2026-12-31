'use strict';
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
const { spawn } = require('node:child_process');
const { Duplex } = require('node:stream');
const { webcrypto, createPrivateKey, createPublicKey, X509Certificate, generateKeyPairSync, sign, randomBytes } = require('node:crypto');
const { writeSafely } = require('./folder.js');
const { rmSync } = require('./remove.js');
const { problem, here } = require('./errors.js');
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const KEY = 'private.pem.key';
const CERT = 'device.pem.crt';
const CA = 'AmazonRootCA1.pem';
const REF = 'enclave-key.ref';
const PUB = 'enclave-key.pub';
const IN_CHIP = /^(cli|agent|app)_/;
const MADE_IN_CHIP = /^agent_/;
const pem = (der, label) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
const read = (file) => { try {
    return fs.readFileSync(file, 'utf8');
}
catch {
    return null;
} };
const readBytes = (file) => { try {
    return fs.readFileSync(file);
}
catch {
    return null;
} };
function keyPlace(id, dir, which = '') {
    if (!dir || !IN_CHIP.test(String(id)) || keysInFilesOnly())
        return 'file';
    if (fs.existsSync(path.join(dir, `${which}${KEY}`)))
        return 'file';
    return fs.existsSync(path.join(dir, `${which}${REF}`)) ? 'enclave' : 'file';
}
const keyStorageOf = (dir) => keyPlace(path.basename(dir), dir);
function inFile(dir) {
    const place = keyPlace(path.basename(dir), dir);
    if (place !== 'file')
        throw new Error(`keys: no way to reach a key kept in ${place}`);
    return dir;
}
const keyFile = (dir, which = '') => path.join(inFile(dir), `${which}${KEY}`);
const fileAt = (dir, which = '') => path.join(dir, `${which}${KEY}`);
const placeIn = (dir, which) => keyPlace(path.basename(dir), dir, which);
let openKey;
class Key {
    #pem = null;
    #chip = null;
    constructor(text, chip) {
        if (chip)
            this.#chip = Object.freeze({ ref: Buffer.from(chip.ref), pub: chip.pub ?? null });
        else
            this.#pem = String(text);
        Object.freeze(this);
    }
    static { openKey = (key) => ({ pem: key.#pem, chip: key.#chip }); }
    toJSON() { return '[key]'; }
}
const pemOf = (key) => (key instanceof Key ? openKey(key).pem : null);
const chipOf = (key) => (key instanceof Key ? openKey(key).chip : null);
const asKey = (text) => (text === null || text === undefined ? null : new Key(text));
const keyStorageOfKey = (key) => (chipOf(key) ? 'enclave' : 'file');
const spki = (k) => k.export({ type: 'spki', format: 'der' });
function publicOf(key) {
    const chip = chipOf(key);
    if (chip) {
        if (!chip.ref.length)
            throw new Error('empty reference');
        return createPublicKey(chip.pub);
    }
    return createPublicKey(createPrivateKey(pemOf(key)));
}
function identityFiles(dir, which = '') {
    const caPath = path.join(dir, CA);
    const certPath = path.join(dir, `${which}${CERT}`);
    if (placeIn(dir, which) === 'enclave')
        return { caPath, certPath, keyRef: path.join(dir, `${which}${REF}`) };
    return { caPath, certPath, keyPath: fileAt(dir, which) };
}
const identityWith = (own, which = '') => {
    const { keyPath, keyRef, certPath, ...rest } = own;
    const { caPath, ...files } = identityFiles(own.dir, which);
    return { ...rest, ...files };
};
const keyFileFilled = (dir) => { try {
    return fs.statSync(keyStorageOf(dir) === 'enclave' ? path.join(dir, REF) : keyFile(dir)).size > 0;
}
catch {
    return false;
} };
function keyIn(dir, which = '') {
    for (let again = false;; again = true) {
        const place = placeIn(dir, which);
        let key;
        if (place === 'enclave') {
            const ref = readBytes(path.join(dir, `${which}${REF}`));
            key = ref === null ? null : new Key(null, { ref, pub: read(path.join(dir, `${which}${PUB}`)) });
        }
        else
            key = asKey(read(fileAt(dir, which)));
        if (key || again || placeIn(dir, which) === place)
            return key;
    }
}
const hasKey = (dir) => { try {
    publicOf(keyIn(dir));
    return true;
}
catch {
    return false;
} };
function usableKeyIn(dir) {
    const key = keyIn(dir);
    if (!key)
        throw new Error('no key');
    publicOf(key);
    return key;
}
function oldPlace(dir) {
    const when = new Date().toISOString().replace(/[:.]/g, '-');
    const whose = /^app_/.test(path.basename(dir)) ? 'app-keys' : 'agent-keys';
    return path.join(path.dirname(path.dirname(dir)), 'old', whose, path.basename(dir), when);
}
const moveTo = (file, to, name = path.basename(file)) => { fs.mkdirSync(to, { recursive: true, mode: 0o700 }); fs.renameSync(file, path.join(to, name)); };
const sameBytes = (a, b) => { const x = readBytes(a); const y = readBytes(b); return x !== null && y !== null && x.equals(y); };
function retire(dir, name, which) {
    const file = path.join(dir, `${which}${name}`);
    if (!fs.existsSync(file))
        return;
    if (which || ['old-', 'new-'].some((w) => sameBytes(file, path.join(dir, `${w}${name}`))))
        rmSync(file, { force: true });
    else
        moveTo(file, oldPlace(dir));
}
function writeKey(dir, key, which = '') { putKey(dir, key, which); retireOther(dir, key, which); }
function putKey(dir, key, which) {
    const chip = chipOf(key);
    if (chip) {
        writeSafely(path.join(dir, `${which}${REF}`), chip.ref);
        writeSafely(path.join(dir, `${which}${PUB}`), chip.pub);
    }
    else
        writeSafely(fileAt(dir, which), pemOf(key));
}
function retireOther(dir, key, which) { for (const name of chipOf(key) ? [KEY] : [REF, PUB])
    retire(dir, name, which); }
const filledKey = (key) => Boolean(pemOf(key)) || Boolean(chipOf(key)?.ref.length);
const keyText = (key) => { const { pem: p, chip } = key instanceof Key ? openKey(key) : {}; return chip ? `chip:${chip.ref.toString('base64')}` : p ?? null; };
const sameKey = (a, b) => keyText(a) === keyText(b);
const secondReading = { wait: () => new Promise((r) => { setTimeout(r, 100); }) };
function fits({ key, cert }) {
    try {
        const certificate = new X509Certificate(cert);
        if (chipOf(key))
            return spki(certificate.publicKey).equals(spki(publicOf(key)));
        return certificate.checkPrivateKey(createPrivateKey(pemOf(key)));
    }
    catch {
        return false;
    }
}
const fitsKeyIn = (dir, certificatePem) => fits({ key: keyIn(dir), cert: certificatePem });
const pairIn = (dir, which = '') => ({ key: keyIn(dir, which), cert: read(path.join(dir, `${which}${CERT}`)) });
function putPair(dir, { key, cert }, which = '', form = () => { }) {
    if (!sameKey(keyIn(dir, which), key))
        putKey(dir, key, which);
    const name = path.join(dir, `${which}${CERT}`);
    if (read(name) !== cert)
        writeSafely(name, cert);
    form();
    retireOther(dir, key, which);
}
function putCertThenKey(dir, { key, cert }, form = () => { }) {
    writeSafely(path.join(dir, CERT), cert);
    form();
    writeKey(dir, key);
}
const putCert = (dir, cert, which) => writeSafely(path.join(dir, `${which}${CERT}`), cert);
const kindIn = (dir, which) => (fs.existsSync(fileAt(dir, which)) ? 'file' : fs.existsSync(path.join(dir, `${which}${REF}`)) ? 'enclave' : null);
const placeByFiles = (dir) => kindIn(dir, '') ?? (fs.existsSync(path.join(dir, PUB)) ? 'enclave' : kindIn(dir, 'new-'));
function removeAside(dir) {
    const before = kindIn(dir, 'old-');
    const keepOld = before !== null && before !== kindIn(dir, '');
    const to = keepOld ? oldPlace(dir) : null;
    for (const which of ['new-', 'old-']) {
        for (const name of [KEY, REF, PUB, CERT]) {
            const file = path.join(dir, `${which}${name}`);
            if (!fs.existsSync(file))
                continue;
            if (which === 'old-' && keepOld)
                moveTo(file, to, name);
            else
                rmSync(file, { force: true });
        }
    }
    let names = [];
    try {
        names = fs.readdirSync(dir);
    }
    catch { }
    for (const n of names) {
        const f = path.join(dir, n);
        if (/^\.(view|making)-[0-9a-f]+$/.test(n) && Date.now() - (fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) > 600_000)
            rmSync(f, { recursive: true, force: true });
    }
}
async function readPair({ certPath }) {
    const dir = path.dirname(certPath);
    const which = path.basename(certPath).slice(0, -CERT.length);
    const once = () => {
        const { keyPath, keyRef } = identityFiles(dir, which);
        if (keyRef)
            return { ref: fs.readFileSync(keyRef), pub: read(path.join(dir, `${which}${PUB}`)), cert: fs.readFileSync(certPath) };
        return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
    };
    try {
        const pair = once();
        if (fits({ key: pair.ref ? new Key(null, pair) : new Key(pair.key), cert: pair.cert }))
            return pair;
    }
    catch { }
    await secondReading.wait();
    return once();
}
async function request(id, keys) {
    const { Pkcs10CertificateRequestGenerator } = require('@peculiar/x509');
    const made = await Pkcs10CertificateRequestGenerator.create({ name: `CN=${id}, O=Asyx`, keys, signingAlgorithm: ALGORITHM }, webcrypto);
    return `${made.toString('pem').trim()}\n`;
}
async function makeKeyAndRequest(id, dir, place) {
    if (place === 'enclave') {
        if (!usesHelper())
            throw problem('chip_not_available');
        try {
            return await chipKeyAndRequest(id, dir);
        }
        catch (cause) {
            throw problem('chip_not_available', { cause });
        }
    }
    if (dir && MADE_IN_CHIP.test(String(id)) && usesHelper()) {
        try {
            return await chipKeyAndRequest(id, dir);
        }
        catch { }
    }
    const keys = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
    return { key: new Key(pem(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey), 'PRIVATE KEY')), csrPem: await request(id, keys) };
}
async function requestFor(id, keyOrDir, dir = typeof keyOrDir === 'string' ? keyOrDir : undefined) {
    const given = typeof keyOrDir === 'string' ? keyIn(keyOrDir) : keyOrDir;
    if (chipOf(given))
        return chipRequest(id, dir, chipOf(given));
    const key = createPrivateKey(pemOf(given));
    const privateKey = await webcrypto.subtle.importKey('pkcs8', key.export({ type: 'pkcs8', format: 'der' }), ALGORITHM, true, ['sign']);
    const publicKey = await webcrypto.subtle.importKey('spki', createPublicKey(key).export({ type: 'spki', format: 'der' }), ALGORITHM, true, ['verify']);
    return request(id, { privateKey, publicKey });
}
const AWS = (endpoint) => ({ host: endpoint, servername: endpoint, port: 443, ALPNProtocols: ['x-amzn-mqtt-ca'] });
function connectTls(identity) {
    if (identity.keyRef) {
        const dir = path.dirname(identity.certPath);
        if (path.basename(identity.keyRef) === REF && path.basename(identity.certPath) === CERT)
            return helperConnection(dir, identity.endpoint);
        return viewConnection(identity, { ref: fs.readFileSync(identity.keyRef), cert: fs.readFileSync(identity.certPath) });
    }
    return tls.connect({ ...AWS(identity.endpoint), ca: fs.readFileSync(identity.caPath), cert: fs.readFileSync(identity.certPath), key: fs.readFileSync(identity.keyPath) });
}
async function connectTlsWithPair(identity) {
    const pair = await readPair(identity);
    if (pair.ref)
        return () => viewConnection(identity, pair);
    return () => tls.connect({ ...AWS(identity.endpoint), ca: fs.readFileSync(identity.caPath), cert: pair.cert, key: pair.key });
}
function viewConnection(identity, { ref, cert }) {
    const dir = path.dirname(identity.certPath);
    const sub = `.view-${randomBytes(6).toString('hex')}`;
    const view = path.join(dir, sub);
    fs.mkdirSync(view, { mode: 0o700 });
    writeSafely(path.join(view, REF), ref);
    writeSafely(path.join(view, CERT), cert);
    writeSafely(path.join(view, CA), fs.readFileSync(identity.caPath));
    const stream = helperConnection(dir, identity.endpoint, 443, sub);
    stream.once('close', () => rmSync(view, { recursive: true, force: true }));
    return stream;
}
function connectionFor(cfg) {
    return keyStorageOf(cfg.dir) === 'enclave' ? helperConnection(cfg.dir, cfg.endpoint) : undefined;
}
const FORM = 1;
const KEY_SAYS = Object.freeze({
    key_try_again: here("The Mac's chip does not answer now: try again."),
    key_run_setup: here('This key does not work on this Mac: run asyx setup.'),
    key_reinstall_asyx: 'The asyx key helper is missing, does not start or is too old: install asyx again.',
});
class KeyError extends Error {
    constructor(code, helperCode, why) {
        super(KEY_SAYS[code]);
        this.name = 'KeyError';
        this.code = code;
        this.helperCode = helperCode;
        if (why)
            this.why = why;
    }
}
const keyErrorOf = (a) => new KeyError(a.code === 'try_again' || a.code === 'unreachable' ? 'key_try_again' : a.code === 'install_again' ? 'key_reinstall_asyx' : 'key_run_setup', a.code, a.say);
const keysInFilesOnly = (env = process.env) => String(env.ASYX_KEYS ?? '').trim() === 'file';
const HELPER_RECORD = 'keys-helper.json';
const NPM_HELPER = /^\/.*\/node_modules\/@asyx\/keys-darwin-arm64\/libexec\/asyx-keys$/;
const runtimeOf = (env, home, platform) => (platform === 'win32' ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'asyx-runtime') : path.join(home, '.asyx-runtime'));
const helperFile = (platform) => (platform === 'win32' ? 'asyx-keys.exe' : 'asyx-keys');
const NPM_HELPER_WINDOWS = /^(?:[A-Za-z]:|\\\\[^\\]+)\\(?:.*\\)?node_modules\\@asyx\\keys-win32-(?:x64|arm64)\\libexec\\asyx-keys\.exe$/;
function helperPath(env = process.env, home = require('node:os').homedir(), folder = path.join(home, '.asyx'), platform = process.platform) {
    if (env.ASYX_KEYS_HELPER)
        return env.ASYX_KEYS_HELPER;
    const runtime = runtimeOf(env, home, platform);
    const current = read(path.join(runtime, 'current'))?.trim();
    if (current && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(current)) {
        const file = path.join(runtime, 'versions', current, 'libexec', helperFile(platform));
        if (fs.existsSync(file))
            return file;
    }
    let recorded = null;
    try {
        recorded = JSON.parse(read(path.join(folder, HELPER_RECORD)) ?? 'null')?.helper;
    }
    catch { }
    return typeof recorded === 'string' && (platform === 'win32' ? NPM_HELPER_WINDOWS : NPM_HELPER).test(recorded) ? recorded : null;
}
const usesHelper = (env = process.env, platform = process.platform) => !keysInFilesOnly(env) && (platform === 'darwin' || platform === 'win32' || Boolean(env.ASYX_KEYS_HELPER));
const whereIs = (dir, sub = '') => ({ folder: path.dirname(path.dirname(dir)), identity: `${path.basename(path.dirname(dir))}/${path.basename(dir)}${sub ? `/${sub}` : ''}` });
const speaksForm = (a) => a.ok === true && Array.isArray(a.forms) && a.forms.includes(FORM);
function startHelper(folder) {
    const file = helperPath(process.env, require('node:os').homedir(), folder);
    if (!file)
        throw new KeyError('key_reinstall_asyx', 'install_again', 'no asyx key helper found');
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
                if (onRest)
                    onRest(buffered);
                return;
            }
        }
    };
    child.stdout.on('data', onData);
}
function helperConnection(dir, host, port = 443, sub = '') {
    const { folder, identity } = whereIs(dir, sub);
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
            if (child)
                child.kill();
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
    linesOf(child, (answer) => {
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
    }, (rest) => { if (rest.length && !stream.push(rest))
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
    child.stdin.write(`${JSON.stringify({ form: FORM, id: 1, op: 'hello' })}\n`);
    child.stdin.write(`${JSON.stringify({ form: FORM, id: 2, op: 'connect', identity, host, port })}\n`);
    return stream;
}
function askHelper(dir, sub, requests, { timeoutMs = 60_000 } = {}) {
    const { folder, identity } = whereIs(dir, sub);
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
                resolve(got.slice(1));
        };
        const timer = setTimeout(() => finish(got.length ? new KeyError('key_try_again', 'try_again', 'the helper did not answer') : new KeyError('key_reinstall_asyx', 'install_again', 'the helper did not answer hello')), timeoutMs);
        child.on('error', (e) => finish(new KeyError('key_reinstall_asyx', 'install_again', e.message)));
        child.stderr.on('data', (c) => { why += c; });
        child.stdin.on('error', () => { });
        linesOf(child, (answer) => {
            if (got.length === 0 && !speaksForm(answer)) {
                finish(new KeyError('key_reinstall_asyx', 'install_again', answer.say || 'the helper does not speak message form 1'));
                return null;
            }
            got.push(answer);
            if (got.length === requests.length + 1)
                finish();
            return null;
        });
        child.on('close', () => finish(got.length ? new KeyError('key_try_again', 'try_again', why.trim() || 'the helper ended') : new KeyError('key_reinstall_asyx', 'install_again', why.trim() || 'the helper ended before its hello answer')));
        const lines = [{ form: FORM, id: 0, op: 'hello' }, ...requests.map((r, i) => ({ form: FORM, id: i + 1, identity, ...r }))];
        child.stdin.end(`${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
    });
}
function publicOfRequest(csrPem) {
    const x509 = require('@peculiar/x509');
    const der = Buffer.from(new x509.Pkcs10CertificateRequest(csrPem).publicKey.rawData);
    return createPublicKey({ key: der, format: 'der', type: 'spki' }).export({ type: 'spki', format: 'pem' });
}
async function chipKeyAndRequest(id, dir) {
    const sub = `.making-${randomBytes(6).toString('hex')}`;
    const making = path.join(dir, sub);
    const was = fs.existsSync(dir);
    try {
        const [made, asked] = await askHelper(dir, sub, [{ op: 'make' }, { op: 'csr', name: id }]);
        if (!made.ok)
            throw keyErrorOf(made);
        if (!asked.ok)
            throw keyErrorOf(asked);
        const csrPem = `${asked.csr.trim()}\n`;
        return { key: new Key(null, { ref: fs.readFileSync(path.join(making, REF)), pub: publicOfRequest(csrPem) }), csrPem };
    }
    finally {
        rmSync(making, { recursive: true, force: true });
        if (!was) {
            try {
                fs.rmdirSync(dir);
            }
            catch { }
        }
    }
}
async function chipRequest(id, dir, chip) {
    if (!dir)
        throw new Error('keys: a key in the chip is asked through its folder');
    const sub = `.making-${randomBytes(6).toString('hex')}`;
    const making = path.join(dir, sub);
    try {
        fs.mkdirSync(making, { mode: 0o700 });
        writeSafely(path.join(making, REF), chip.ref);
        const [asked] = await askHelper(dir, sub, [{ op: 'csr', name: id }]);
        if (!asked.ok)
            throw keyErrorOf(asked);
        return `${asked.csr.trim()}\n`;
    }
    finally {
        rmSync(making, { recursive: true, force: true });
    }
}
async function chipKeyWorks(id, dir) {
    if (keyPlace(id, dir) !== 'enclave')
        return null;
    try {
        const [asked] = await askHelper(dir, '', [{ op: 'csr', name: id }]);
        if (asked.ok)
            return true;
        throw keyErrorOf(asked);
    }
    catch (e) {
        if (e instanceof KeyError && e.code === 'key_run_setup')
            return false;
        throw e;
    }
}
function setChipKeyAside(dir) {
    const to = oldPlace(dir);
    for (const name of [REF, PUB])
        if (fs.existsSync(path.join(dir, name)))
            moveTo(path.join(dir, name), to);
}
function secureContextFor(identity) {
    for (const p of [identity.caPath, identity.certPath, identity.keyPath])
        if (!fs.existsSync(p))
            throw new Error(`missing file: ${p}`);
    return tls.createSecureContext({ ca: fs.readFileSync(identity.caPath), cert: fs.readFileSync(identity.certPath), key: fs.readFileSync(identity.keyPath) });
}
let ticketPair;
const ticketKey = () => { ticketPair ||= generateKeyPairSync('rsa', { modulusLength: 2048 }); return ticketPair; };
const standInTicketKey = Object.freeze({
    publicJwk: () => ticketKey().publicKey.export({ format: 'jwk' }),
    sign: (body) => sign('RSA-SHA256', Buffer.from(body), ticketKey().privateKey).toString('base64url'),
});
let issuer;
async function standInCertificateFor(csrPem) {
    const x509 = require('@peculiar/x509');
    x509.cryptoProvider.set(webcrypto);
    issuer ||= webcrypto.subtle.generateKey(ALGORITHM, false, ['sign', 'verify']);
    const asked = new x509.Pkcs10CertificateRequest(csrPem);
    const cert = await x509.X509CertificateGenerator.create({
        subject: asked.subject, issuer: 'CN=Stand-in for Asyx', notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 86_400_000),
        publicKey: await asked.publicKey.export(ALGORITHM, ['verify'], webcrypto), signingKey: (await issuer).privateKey, signingAlgorithm: ALGORITHM,
    }, webcrypto);
    return { id: asked.subjectName.getField('CN')[0], publicKey: Buffer.from(asked.publicKey.rawData).toString('base64'), certificatePem: `${cert.toString('pem')}\n` };
}
module.exports = {
    keyPlace, Key, identityFiles, identityWith, keyFileFilled, hasKey, keyIn, usableKeyIn, writeKey, sameKey, filledKey,
    secondReading, fits, fitsKeyIn, pairIn, putPair, putCertThenKey, putCert, removeAside,
    makeKeyAndRequest, requestFor, connectTls, connectTlsWithPair, secureContextFor, standInTicketKey, standInCertificateFor,
    keyStorageOf, keysInFilesOnly, helperPath, helperConnection, connectionFor, KeyError, KEY_SAYS,
    keyStorageOfKey, usesHelper, chipKeyWorks, setChipKeyAside, placeByFiles,
};
