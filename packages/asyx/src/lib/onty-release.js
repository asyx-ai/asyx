import { createHash } from 'node:crypto';
import { ONTY_SIGNING_KEYS } from './onty-signing-keys.js';
import { passesWith } from './release-signature.js';
export const FORMAT = 'asyx-onty-signature-1';
export const PRODUCT = 'onty';
export const KINDS = Object.freeze(['release', 'guide']);
export const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,39})?$/;
export const HASH_RE = /^[0-9a-f]{64}$/;
export const fileName = (kind, version) => (kind === 'guide' ? 'install.md' : `onty-${version}.tgz`);
export const signatureName = (kind, version) => `${fileName(kind, version)}.sig.json`;
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export class SignatureRefused extends Error {
    constructor(message) { super(message); this.name = 'SignatureRefused'; this.code = 'signature_refused'; }
}
export function statement({ kind, version, sha256: hash }) {
    if (!KINDS.includes(kind) || !VERSION_RE.test(version) || !HASH_RE.test(hash))
        throw new Error('a statement needs a kind, a version and a hash');
    return JSON.stringify({ product: PRODUCT, kind, version, sha256: hash });
}
export const signatureFile = (signed, signature) => `${JSON.stringify({ format: FORMAT, signed, signature: Buffer.from(signature).toString('base64') }, null, 2)}\n`;
const read = (text) => { try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' ? o : {};
}
catch {
    return {};
} };
export function checkSignature(text, { kind, keys = ONTY_SIGNING_KEYS } = {}) {
    const { format, signed, signature } = read(text);
    if (format !== FORMAT || typeof signed !== 'string' || typeof signature !== 'string')
        throw new SignatureRefused('This is not a signature file of Asyx.');
    const passes = (key) => passesWith(typeof key === 'string' ? key : key?.pem, signed, signature);
    const key = Object.keys(keys).find((name) => passes(keys[name]));
    if (!key)
        throw new SignatureRefused('The signature is not one of Asyx.');
    const s = read(signed);
    if (s.product !== PRODUCT)
        throw new SignatureRefused('The signature is for another product.');
    if (s.kind !== kind)
        throw new SignatureRefused(`The signature is for ${s.kind === 'guide' ? 'a guide' : 'a release'}, not for ${kind === 'guide' ? 'a guide' : 'a release'}.`);
    if (!VERSION_RE.test(s.version) || !HASH_RE.test(s.sha256))
        throw new SignatureRefused('The signature names no version or no hash.');
    return { product: s.product, kind: s.kind, version: s.version, sha256: s.sha256, key };
}
