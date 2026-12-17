'use strict';
const { webcrypto } = require('node:crypto');
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const pem = (der, label) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
async function makeKeyAndRequest(id) {
    const { Pkcs10CertificateRequestGenerator } = require('@peculiar/x509');
    const keys = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
    const request = await Pkcs10CertificateRequestGenerator.create({ name: `CN=${id}, O=Asyx`, keys, signingAlgorithm: ALGORITHM }, webcrypto);
    return { keyPem: pem(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey), 'PRIVATE KEY'), csrPem: `${request.toString('pem').trim()}\n` };
}
module.exports = { makeKeyAndRequest };
