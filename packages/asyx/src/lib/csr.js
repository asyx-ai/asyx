import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { asyxFolder, withFolderLock, writeSafely } from '@asyx/agent/folder';
import { setMode } from './private-modes.js';
import { keyAndRequest } from './keys.js';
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
export async function ensureKeyAndCsr(clientId, options = {}) {
    const { baseDir } = options;
    const dir = options.dir || certsDirFor(clientId, baseDir);
    const lock = { dir: options.dir ? path.dirname(path.dirname(options.dir)) : baseDir || asyxFolder() };
    await ensureDir(dir);
    const csrPath = path.join(dir, 'device.csr.pem');
    const { csrPem, ...key } = await keyAndRequest(clientId, dir, lock);
    if (!/^-----BEGIN CERTIFICATE REQUEST-----[\s\S]*-----END CERTIFICATE REQUEST-----\s*$/.test(csrPem)) {
        throw new Error('csr_generation_failed');
    }
    withFolderLock(() => writeSafely(csrPath, csrPem), lock);
    setMode(csrPath, 0o600);
    return { ...key, csrPath, csrPem, dir };
}
