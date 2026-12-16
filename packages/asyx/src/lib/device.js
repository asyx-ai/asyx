import * as fs from "fs";
import { homedir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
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
    fs.writeFileSync(FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
    setMode(FILE, 0o600);
}
export function loadOrCreateClientId() {
    keepPrivate();
    if (!fs.existsSync(DIR)) {
        fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
        setMode(DIR, 0o700);
    }
    if (fs.existsSync(FILE)) {
        const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
        if (raw?.clientId)
            return raw.clientId;
    }
    const clientId = "cli_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
    writeDevice({ clientId });
    return clientId;
}
export function resetClientId() {
    if (fs.existsSync(FILE)) {
        writeDevice({});
    }
}
export function getDeviceJsonPath() {
    keepPrivate();
    return FILE;
}
