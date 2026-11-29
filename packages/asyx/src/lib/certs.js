import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export function certsDirFor(clientId) {
    const base = path.join(os.homedir(), '.asyx', 'certs', clientId);
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    return base;
}
export function writeCertBundle({ clientId, certPem, caPem, keyPem, endpoint, region }) {
    if (!clientId)
        throw new Error('missing clientId');
    if (!certPem || !caPem)
        throw new Error('missing certificate bundle');
    const dir = certsDirFor(clientId);
    fs.writeFileSync(path.join(dir, 'device.pem.crt'), certPem, { mode: 0o600 });
    if (keyPem)
        fs.writeFileSync(path.join(dir, 'private.pem.key'), keyPem, { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'AmazonRootCA1.pem'), caPem, { mode: 0o644 });
    const manifest = { clientId, endpoint, region, when: Math.floor(Date.now() / 1000) };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    return dir;
}
