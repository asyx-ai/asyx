import { readFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { webcrypto } from 'node:crypto';
const KEY = 'private.pem.key';
export function keyPlace(identityId) {
    return 'file';
}
export function keyFromDir(dir, missing) {
    const place = keyPlace(basename(dir));
    if (place !== 'file')
        throw new Error(`keys: no way to reach a key kept in ${place}`);
    const file = join(dir, KEY);
    if (!existsSync(file))
        missing(file);
    return readFileSync(file, 'utf8');
}
export function readExportedBundle(file) {
    return readFileSync(file, 'utf8');
}
export function coreCredentials(c) {
    return { endpoint: c.endpoint, clientId: c.identityId, ca: Buffer.from(c.caPem), cert: Buffer.from(c.certificatePem), key: Buffer.from(c.privateKeyPem) };
}
const pem = (buf, label) => `-----BEGIN ${label}-----\n${Buffer.from(buf).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
export async function newKeyAndCsr(identityId) {
    const { cryptoProvider, Pkcs10CertificateRequestGenerator } = await import('@peculiar/x509');
    cryptoProvider.set(webcrypto);
    const alg = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
    const keys = await webcrypto.subtle.generateKey(alg, true, ['sign', 'verify']);
    const csr = await Pkcs10CertificateRequestGenerator.create({ name: `CN=${identityId}, O=Asyx`, keys, signingAlgorithm: alg });
    const privateKeyPem = pem(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey), 'PRIVATE KEY');
    return { privateKeyPem, csrPem: csr.toString('pem') };
}
