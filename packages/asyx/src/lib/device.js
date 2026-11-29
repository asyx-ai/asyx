import * as fs from "fs";
import { homedir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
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
export function loadOrCreateClientId() {
    if (!fs.existsSync(DIR))
        fs.mkdirSync(DIR, { recursive: true });
    if (fs.existsSync(FILE)) {
        const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
        if (raw?.clientId)
            return raw.clientId;
    }
    const clientId = "cli_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
    fs.writeFileSync(FILE, JSON.stringify({ clientId }, null, 2));
    return clientId;
}
export function resetClientId() {
    if (fs.existsSync(FILE)) {
        fs.writeFileSync(FILE, JSON.stringify({}, null, 2));
    }
}
export function getDeviceJsonPath() {
    return FILE;
}
