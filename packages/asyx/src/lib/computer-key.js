import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { here } from './key-storage.js';
import { helperConnection, usesHelper, keyStorageOf, chipKeys } from './keys.js';
const PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export async function openTunnels({ list, home = os.homedir(), not = [process.pid, process.ppid], platform = process.platform } = {}) {
    const { processes, ownProcesses } = await import('../commands/uninstall.js');
    let all;
    try {
        all = (list ?? processes)();
    }
    catch {
        return [];
    }
    const runtime = path.join(home, '.asyx-runtime');
    const own = ownProcesses(all, { folders: [runtime, PACKAGE], files: [path.join(home, '.local', 'bin', platform === 'win32' ? 'asyx.cmd' : 'asyx')], not, platform });
    const waits = (p) => platform === 'win32' && /^"?(?:[^"]*\\)?cmd(?:\.exe)?"?(?: |$)/i.test(p.command);
    return own.filter((p) => p.mine && !waits(p) && / tunnel(?: |$)/.test(p.command)).map(({ pid, command }) => ({ pid, command: command.length > 120 ? `${command.slice(0, 119)}…` : command }));
}
export async function firstConnection({ dir, endpoint, clientId, timeoutMs = 20_000, connection = helperConnection }) {
    const { default: mqtt } = await import('mqtt');
    return new Promise((resolve, reject) => {
        let done = false;
        const client = new mqtt.MqttClient(() => connection(dir, endpoint, 443), {
            clientId: `${clientId}_keys_${crypto.randomBytes(4).toString('hex')}`, clean: true, reconnectPeriod: 0, connectTimeout: timeoutMs, protocolVersion: 4, keepalive: 30,
        });
        const end = (err) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            client.end(true, () => (err ? reject(err) : resolve()));
        };
        const timer = setTimeout(() => end(new Error('the new key did not connect in time')), timeoutMs + 1000);
        client.once('connect', () => end());
        client.once('error', (e) => end(e));
        client.once('close', () => end(new Error('the connection closed before AWS IoT took it')));
    });
}
export const PROTECT_LINE = here("Run asyx setup once to protect this Mac's keys.");
export async function protectLine({ home = os.homedir(), env = process.env, tunnels = () => openTunnels({ home }), chip = (dir) => chipKeys(dir, { timeoutMs: 3000 }) } = {}) {
    if (!usesHelper(env))
        return null;
    let id;
    try {
        id = JSON.parse(fs.readFileSync(path.join(env.ASYX_CONFIG_DIR?.trim() || path.join(home, '.asyx'), 'device.json'), 'utf8')).clientId;
    }
    catch {
        return null;
    }
    if (typeof id !== 'string' || !/^cli_[A-F0-9]{12}$/.test(id))
        return null;
    const dir = path.join(home, '.asyx', 'certs', id);
    if (!fs.existsSync(path.join(dir, 'device.pem.crt')) || keyStorageOf(dir) !== 'file')
        return null;
    if ((await chip(dir)).keys !== 'enclave')
        return null;
    if ((await tunnels()).length)
        return null;
    return PROTECT_LINE;
}
const NO_LINE = ['setup', 'tunnel', 'mqtt', 'sts'];
export async function protectLineFor(args, deps = {}) {
    if (!args.length || NO_LINE.includes(args[0]) || args.includes('--json'))
        return null;
    return protectLine(deps);
}
