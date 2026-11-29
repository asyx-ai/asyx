import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
export function loadAwsIotConfig() {
    const home = process.env.HOME || process.env.USERPROFILE || ".";
    const devPath = join(home, ".asyx", "device.json");
    const dev = existsSync(devPath) ? JSON.parse(readFileSync(devPath, "utf8")) : {};
    const clientId = process.env.ASYX_CLIENT_ID || dev.clientId;
    if (!clientId)
        throw new Error("missing clientId (ASYX_CLIENT_ID or ~/.asyx/device.json)");
    if (!/^(cli|app)_[A-F0-9]{12}$/.test(clientId))
        throw new Error(`invalid clientId format: ${clientId}`);
    const isApp = /^app_[A-F0-9]{12}$/.test(clientId);
    const base = isApp ? join(home, ".asyx", "apps", clientId) : join(home, ".asyx", "certs", clientId);
    const manifestPath = join(base, "manifest.json");
    if (!existsSync(manifestPath))
        throw new Error(`missing manifest: ${manifestPath}`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const endpoint = manifest.endpoint;
    const region = manifest.region;
    if (!endpoint || !/^[a-z0-9\.\-]+\.iot\.[a-z0-9\-]+\.amazonaws\.com$/.test(endpoint))
        throw new Error(`invalid endpoint in manifest: ${endpoint}`);
    if (!region || !/^[a-z0-9\-]+$/.test(region))
        throw new Error(`invalid region in manifest: ${region}`);
    if (!/^(cli|app)_[A-F0-9]{12}$/.test(clientId))
        throw new Error(`invalid clientId format: ${clientId}`);
    const caPath = join(base, "AmazonRootCA1.pem");
    const certPath = join(base, "device.pem.crt");
    const keyPath = join(base, "private.pem.key");
    for (const p of [caPath, certPath, keyPath]) {
        if (!existsSync(p))
            throw new Error(`missing file: ${p}`);
    }
    return { endpoint, region, clientId, certPath, keyPath, caPath };
}
