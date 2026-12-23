import { createHash, createPublicKey, verify } from 'node:crypto';
import { SIGNING_KEYS } from './onty-signing-keys.js';
export const FORMAT = 'asyx-onty-signature-1';
export const PRODUCTS = Object.freeze(['asyx', 'onty']);
export const KINDS = Object.freeze(['release', 'replacement', 'channel']);
export const CHANNELS = Object.freeze(['latest', 'stable']);
export const KEY_NAMES = Object.freeze(['release', 'spare']);
export const FIELDS = Object.freeze(['product', 'kind', 'version', 'sha256', 'channel', 'number', 'endsAt', 'key']);
export const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,39})?$/;
export const HASH_RE = /^[0-9a-f]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY = 24 * 60 * 60 * 1000;
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export class SignatureRefused extends Error {
    constructor(message, code = 'signature_invalid') { super(message); this.name = 'SignatureRefused'; this.code = code; }
}
const no = (message, code) => { throw new SignatureRefused(message, code); };
function fieldsProblem(s) {
    if (!PRODUCTS.includes(s.product))
        return 'names no product of Asyx';
    if (!KINDS.includes(s.kind))
        return 'names no kind';
    if (!KEY_NAMES.includes(s.key))
        return 'names no key';
    if (typeof s.version !== 'string' || !VERSION_RE.test(s.version))
        return 'names no version';
    if (s.kind === 'channel') {
        if (s.sha256 !== undefined)
            return 'is a channel file and names a hash';
        if (!CHANNELS.includes(s.channel))
            return 'names no channel';
        if (!Number.isSafeInteger(s.number) || s.number < 1)
            return 'names no number';
        if (typeof s.endsAt !== 'string' || !ISO_RE.test(s.endsAt) || new Date(s.endsAt).toISOString() !== s.endsAt)
            return 'names no end date';
        return null;
    }
    if (s.channel !== undefined || s.number !== undefined || s.endsAt !== undefined)
        return 'is a release and names a channel';
    if (typeof s.sha256 !== 'string' || !HASH_RE.test(s.sha256))
        return 'names no hash';
    return null;
}
export function statementText(fields) {
    const unknown = Object.keys(fields).filter((k) => !FIELDS.includes(k) && fields[k] !== undefined);
    if (unknown.length)
        throw new Error(`a statement has no field ${unknown.join(', ')}`);
    const o = {};
    for (const k of FIELDS)
        if (fields[k] !== undefined)
            o[k] = fields[k];
    const why = fieldsProblem(o);
    if (why)
        throw new Error(`the statement ${why}`);
    return JSON.stringify(o);
}
export const digestOf = (signed) => sha256(Buffer.from(signed, 'utf8'));
export const signatureFile = (signed, signature) => `${JSON.stringify({ format: FORMAT, signed, signature: Buffer.from(signature).toString('base64') }, null, 2)}\n`;
const parse = (text) => { try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}
catch {
    return null;
} };
const isP256 = (key) => key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
const entryOf = (keys, name) => (Object.hasOwn(keys, name) ? keys[name] : null);
export function passesWith(pem, signed, signature) {
    if (typeof pem !== 'string' || !pem)
        return false;
    let key;
    try {
        key = createPublicKey(pem);
    }
    catch {
        return false;
    }
    if (!isP256(key))
        return false;
    try {
        return verify('sha256', Buffer.from(signed, 'utf8'), key, Buffer.isBuffer(signature) ? signature : Buffer.from(signature, 'base64'));
    }
    catch {
        return false;
    }
}
export function checkSigned(text, { product, kinds, keys = SIGNING_KEYS, testKeys = false } = {}) {
    const wanted = [].concat(kinds ?? []);
    const file = parse(text);
    if (!file || file.format !== FORMAT || typeof file.signed !== 'string' || typeof file.signature !== 'string' || Object.keys(file).join() !== 'format,signed,signature')
        no('This is not a signature file of Asyx.');
    const s = parse(file.signed);
    if (!s)
        no('The signed statement is not readable.');
    if (s.product !== product)
        no(`The signature is for ${PRODUCTS.includes(s.product) ? s.product : 'another product'}, not for ${product}.`);
    if (!wanted.includes(s.kind))
        no(`The signature is for ${KINDS.includes(s.kind) ? `a ${s.kind} file` : 'another kind of file'}, not for ${wanted.map((k) => `a ${k} file`).join(' or ')}.`);
    const entry = typeof s.key === 'string' ? entryOf(keys, s.key) : null;
    if (!entry)
        no('The signature names a key asyx does not carry.');
    if (!entry.may?.[product]?.includes(s.kind))
        no(`The ${s.key} key may not sign ${s.kind === 'release' ? 'an ordinary release' : `a ${s.kind} file`} of ${product}.`);
    const unknown = Object.keys(s).filter((k) => !FIELDS.includes(k));
    if (unknown.length)
        no(`The signed statement has a field asyx does not know (${unknown.join(', ')}).`);
    let canonical;
    try {
        canonical = statementText(s);
    }
    catch (e) {
        no(`The signed statement ${e.message.replace(/^the statement /, '')}.`);
    }
    if (canonical !== file.signed)
        no('The signed statement is not in the one form asyx checks.');
    if (entry.test && !testKeys)
        no(`The ${s.key} key is a test key.`);
    if (!entry.pem)
        no(`asyx carries no public half of the ${s.key} key yet, so nothing signed can pass.`);
    if (!passesWith(entry.pem, file.signed, file.signature))
        no(`The signature does not pass with the ${s.key} key.`);
    return s;
}
export function checkChannel(text, { product, channel, lastNumber = 0, now = Date.now(), keys = SIGNING_KEYS, testKeys = false } = {}) {
    const s = checkSigned(text, { product, kinds: 'channel', keys, testKeys });
    if (s.channel !== channel)
        no(`The channel file is for ${s.channel}, not for ${channel}.`);
    if (s.number < lastNumber)
        no(`The channel file's number ${s.number} is lower than ${lastNumber}, the last one seen.`, 'channel_older');
    if (Date.parse(s.endsAt) + DAY < now)
        no(`The channel file ended on ${s.endsAt.slice(0, 10)}, by this computer's clock.`, 'channel_expired');
    return s;
}
export function releaseKeyProblems(keys = SIGNING_KEYS) {
    const out = [];
    for (const name of KEY_NAMES) {
        const e = entryOf(keys, name);
        if (!e) {
            out.push(`there is no ${name} key`);
            continue;
        }
        if (e.test)
            out.push(`the ${name} key is a test key`);
        if (e.pem) {
            let k = null;
            try {
                k = createPublicKey(e.pem);
            }
            catch { }
            if (!k || !isP256(k))
                out.push(`the ${name} key is not a P-256 public key`);
        }
    }
    for (const name of Object.keys(keys))
        if (!KEY_NAMES.includes(name))
            out.push(`there is a key named ${name}`);
    return out;
}
