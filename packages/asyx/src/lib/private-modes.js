import * as fs from 'node:fs';
import * as os from 'node:os';
import path from 'node:path';
export function setMode(target, mode) {
    if (process.platform === 'win32')
        return;
    try {
        fs.chmodSync(target, mode);
    }
    catch { }
}
function foldersIn(dir) {
    try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
    }
    catch {
        return [];
    }
}
export function keepPrivate(home = os.homedir()) {
    if (home) {
        const root = path.join(home, '.asyx');
        setMode(root, 0o700);
        setMode(path.join(root, 'device.json'), 0o600);
        for (const parent of [path.join(root, 'certs'), path.join(root, 'apps'), path.join(root, 'agents'), path.join(root, 'services')]) {
            setMode(parent, 0o700);
            for (const dir of foldersIn(parent)) {
                setMode(dir, 0o700);
                setMode(path.join(dir, 'device.csr.pem'), 0o600);
            }
        }
    }
    const configDir = process.env.ASYX_CONFIG_DIR?.trim();
    if (configDir)
        setMode(path.join(configDir, 'device.json'), 0o600);
}
