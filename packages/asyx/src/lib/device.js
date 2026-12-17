import * as fs from "fs";
import { homedir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { withFolderLock, writeSafely } from "@asyx/agent/folder";
import { keepPrivate, setMode } from "./private-modes.js";
function resolveConfigDir() {
    if (process.env.ASYX_CONFIG_DIR && process.env.ASYX_CONFIG_DIR.trim()) {
        return process.env.ASYX_CONFIG_DIR.trim();
    }
    const home = homedir();
    if (home)
        return join(home, ".asyx");
    if (process.env.USERPROFILE)
        return join(process.env.USERPROFILE, ".asyx");
    if (process.env.HOMEDRIVE && process.env.HOMEPATH) {
        return join(`${process.env.HOMEDRIVE}${process.env.HOMEPATH}`, ".asyx");
    }
    throw new Error("Unable to determine Asyx config directory (missing home directory)");
}
const DIR = resolveConfigDir();
const FILE = join(DIR, "device.json");
function writeDevice(record) {
    writeSafely(FILE, JSON.stringify(record, null, 2));
    setMode(FILE, 0o600);
}
export function loadOrCreateClientId() {
    keepPrivate();
    if (!fs.existsSync(DIR)) {
        fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
        setMode(DIR, 0o700);
    }
    const known = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8"))?.clientId : undefined);
    return known() || withFolderLock(() => {
        const now = known();
        if (now)
            return now;
        const clientId = "cli_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
        writeDevice({ clientId });
        return clientId;
    }, { dir: DIR });
}
export function resetClientId() {
    if (fs.existsSync(FILE)) {
        withFolderLock(() => writeDevice({}), { dir: DIR });
    }
}
export function getDeviceJsonPath() {
    keepPrivate();
    return FILE;
}
