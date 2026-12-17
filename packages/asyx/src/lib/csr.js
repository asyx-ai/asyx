import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import nodeCrypto, { webcrypto } from 'node:crypto';
import { cryptoProvider, Pkcs10CertificateRequestGenerator } from '@peculiar/x509';
import { asyxFolder, withFolderLock, writeSafely } from '@asyx/agent/folder';
import { setMode } from './private-modes.js';
const crypto = webcrypto;
cryptoProvider.set(crypto);
function bufferToPem(arrayBuffer, header) {
    const base64 = Buffer.from(arrayBuffer).toString('base64');
    const chunks = base64.match(/.{1,64}/g) || [];
    const pem = [
        `-----BEGIN ${header}-----`,
        ...chunks,
        `-----END ${header}-----`
    ].join('\n');
    return pem + '\n';
}
function pemToBuffer(pem) {
    const base64 = pem
        .replace(/-----BEGIN [\s\S]+?-----/, '')
        .replace(/-----END [\s\S]+?-----/, '')
        .replace(/\s/g, '');
    const buffer = Buffer.from(base64, 'base64');
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}
function certsDirFor(clientId, baseDir) {
    if (baseDir) {
        return path.join(baseDir, 'certs', clientId);
    }
    const home = os.homedir();
    return path.join(home, '.asyx', 'certs', clientId);
}
async function ensureDir(p) {
    await fs.mkdir(p, { recursive: true, mode: 0o700 });
}
async function chmodIfExists(p, mode) {
    try {
        await fs.chmod(p, mode);
    }
    catch {
    }
}
async function importPrivateKey(pkcs8Bytes) {
    const alg = {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
    };
    const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8Bytes, alg, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', privateKey);
    const publicJwk = {
        kty: jwk.kty,
        n: jwk.n,
        e: jwk.e,
        alg: jwk.alg,
        key_ops: ['verify']
    };
    const publicKey = await crypto.subtle.importKey('jwk', publicJwk, alg, true, ['verify']);
    return { privateKey, publicKey };
}
export async function ensureKeyAndCsr(clientId, options = {}) {
    const { baseDir } = options;
    const dir = options.dir || certsDirFor(clientId, baseDir);
    const lock = { dir: options.dir ? path.dirname(path.dirname(options.dir)) : baseDir || asyxFolder() };
    await ensureDir(dir);
    const keyPath = path.join(dir, 'private.pem.key');
    const csrPath = path.join(dir, 'device.csr.pem');
    const alg = {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
    };
    let keyPair;
    let made = false;
    if (!fssync.existsSync(keyPath)) {
        keyPair = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
        const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
        const pkcs8Pem = bufferToPem(pkcs8, 'PRIVATE KEY');
        const nodePrivateKey = nodeCrypto.createPrivateKey({
            key: pkcs8Pem,
            format: 'pem'
        });
        const pkcs1Pem = nodePrivateKey.export({
            type: 'pkcs1',
            format: 'pem'
        });
        made = withFolderLock(() => {
            if (fssync.existsSync(keyPath))
                return false;
            writeSafely(keyPath, pkcs1Pem);
            return true;
        }, lock);
    }
    if (!made) {
        const keyPem = await fs.readFile(keyPath, 'utf8');
        const isPkcs1 = keyPem.includes('BEGIN RSA PRIVATE KEY');
        let pkcs8Bytes;
        if (isPkcs1) {
            const nodePrivateKey = nodeCrypto.createPrivateKey({
                key: keyPem,
                format: 'pem'
            });
            const pkcs8Pem = nodePrivateKey.export({
                type: 'pkcs8',
                format: 'pem'
            });
            pkcs8Bytes = pemToBuffer(pkcs8Pem);
        }
        else {
            const nodePrivateKey = nodeCrypto.createPrivateKey({
                key: keyPem,
                format: 'pem'
            });
            const pkcs1Pem = nodePrivateKey.export({
                type: 'pkcs1',
                format: 'pem'
            });
            pkcs8Bytes = pemToBuffer(keyPem);
            withFolderLock(() => writeSafely(keyPath, pkcs1Pem), lock);
        }
        keyPair = await importPrivateKey(pkcs8Bytes);
    }
    const csr = await Pkcs10CertificateRequestGenerator.create({
        name: `CN=${clientId}, O=Asyx`,
        keys: keyPair,
        signingAlgorithm: alg
    });
    const csrPem = csr.toString('pem');
    if (!/^-----BEGIN CERTIFICATE REQUEST-----[\s\S]*-----END CERTIFICATE REQUEST-----\s*$/.test(csrPem)) {
        throw new Error('csr_generation_failed');
    }
    withFolderLock(() => writeSafely(csrPath, csrPem), lock);
    setMode(csrPath, 0o600);
    return { keyPath, csrPath, csrPem, dir };
}
