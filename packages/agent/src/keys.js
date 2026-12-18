'use strict';
const { webcrypto, createPrivateKey, createPublicKey } = require('node:crypto');
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const pem = (der, label) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
async function request(id, keys) {
    const { Pkcs10CertificateRequestGenerator } = require('@peculiar/x509');
    const made = await Pkcs10CertificateRequestGenerator.create({ name: `CN=${id}, O=Asyx`, keys, signingAlgorithm: ALGORITHM }, webcrypto);
    return `${made.toString('pem').trim()}\n`;
}
async function makeKeyAndRequest(id) {
    const keys = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
    return { keyPem: pem(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey), 'PRIVATE KEY'), csrPem: await request(id, keys) };
}
async function requestFor(id, keyPem) {
    const key = createPrivateKey(keyPem);
    const privateKey = await webcrypto.subtle.importKey('pkcs8', key.export({ type: 'pkcs8', format: 'der' }), ALGORITHM, true, ['sign']);
    const publicKey = await webcrypto.subtle.importKey('spki', createPublicKey(key).export({ type: 'spki', format: 'der' }), ALGORITHM, true, ['verify']);
    return request(id, { privateKey, publicKey });
}
module.exports = { makeKeyAndRequest, requestFor };
