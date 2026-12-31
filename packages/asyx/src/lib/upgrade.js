import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { npmWord } from './printed-lines.js';
import { rmSync } from './remove.js';
import { CHANNELS, VERSION_RE, checkChannel, checkSigned, sha256 } from './release-signature.js';
const HERE = fileURLToPath(import.meta.url);
const DAY = 24 * 60 * 60 * 1000;
const LOCK_LEFT_BEHIND = 60 * 60 * 1000;
const SMALL_FILE = 1024 * 1024;
export class UpgradeStopped extends Error {
    constructor(message, code = 'failed') { super(message); this.code = code; }
}
const stop = (message, code) => { throw new UpgradeStopped(message, code); };
export function newer(a, b) {
    const [x, xp = ''] = a.split(/-(.*)/s);
    const [y, yp = ''] = b.split(/-(.*)/s);
    const n = x.split('.').map(Number);
    const m = y.split('.').map(Number);
    for (let i = 0; i < 3; i++)
        if (n[i] !== m[i])
            return n[i] > m[i];
    if (xp === yp)
        return false;
    return !xp || (Boolean(yp) && xp > yp);
}
const read = (file) => { try {
    return fs.readFileSync(file, 'utf8');
}
catch {
    return null;
} };
const readObject = (file) => { try {
    const o = JSON.parse(read(file));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
}
catch {
    return {};
} };
const writeWhole = (file, text) => writeSafely(file, text, { mode: 0o644 });
const writable = (dir) => {
    try {
        fs.accessSync(dir, fs.constants.W_OK);
        if (process.platform === 'win32') {
            const probe = path.join(dir, `.asyx-${process.pid}`);
            fs.closeSync(fs.openSync(probe, 'w'));
            try {
                rmSync(probe, { force: true, maxRetries: 5 });
            }
            catch { }
        }
        return true;
    }
    catch {
        return false;
    }
};
const nodesOf = (dir) => [path.join(dir, 'node', 'bin', 'node'), path.join(dir, 'node', 'node.exe')];
export function installOf({ file = HERE, home = os.homedir() } = {}) {
    const root = path.resolve(path.dirname(file), '..', '..');
    const version = readObject(path.join(root, 'package.json')).version;
    const runtime = path.join(home, '.asyx-runtime');
    const modules = path.dirname(root);
    const above = path.dirname(modules);
    if (path.basename(root) !== 'asyx' || path.basename(modules) !== 'node_modules')
        return { how: 'other', version, runtime };
    if (path.basename(above) === 'lib') {
        const prefix = path.dirname(above);
        const ownNode = nodesOf(prefix).some((f) => fs.existsSync(f));
        if (ownNode && path.basename(path.dirname(prefix)) === 'versions')
            return { how: 'script', version, runtime: path.dirname(path.dirname(prefix)) };
        if (!ownNode && fs.existsSync(path.join(prefix, 'bin', 'asyx')))
            return { how: 'npm', version, runtime, prefix, modules };
    }
    if (fs.existsSync(path.join(above, 'asyx.cmd')))
        return { how: 'npm', version, runtime, prefix: above, modules };
    return { how: 'other', version, runtime };
}
const settingsFile = (runtime) => path.join(runtime, 'settings.json');
const stateFile = (runtime) => path.join(runtime, 'state.json');
export function settingsOf(runtime) {
    const s = readObject(settingsFile(runtime));
    const version = (v) => (VERSION_RE.test(v ?? '') ? v : undefined);
    return { channel: CHANNELS.includes(s.channel) ? s.channel : 'latest', version: version(s.version), auto: s.auto !== false, hold: version(s.hold) };
}
function saveSettings(runtime, change) {
    const { channel, version, auto, hold } = { ...settingsOf(runtime), ...change };
    fs.mkdirSync(runtime, { recursive: true });
    writeWhole(settingsFile(runtime), `${JSON.stringify({ channel, version, auto: auto ? undefined : false, hold }, null, 2)}\n`);
}
const stateOf = (runtime) => readObject(stateFile(runtime));
const saveState = (runtime, change) => writeWhole(stateFile(runtime), `${JSON.stringify({ ...stateOf(runtime), ...change }, null, 2)}\n`);
export function currentOf(install) {
    if (install.how === 'npm')
        return readObject(path.join(install.modules, 'asyx', 'package.json')).version ?? install.version;
    const v = read(path.join(install.runtime, 'current'))?.trim();
    return VERSION_RE.test(v ?? '') ? v : install.version;
}
const isOn = (value) => Boolean(value?.trim()) && !/^(0|off|no|false)$/i.test(value.trim());
const isOff = (value) => /^(0|off|no|false)$/i.test(value?.trim() ?? '');
const BLOCKED = 'ASYX_NO_UPGRADES is set on this computer, and it blocks every upgrade of asyx.';
export const npmFolderWritable = (i) => [i.modules, path.join(i.modules, 'asyx'), path.join(i.prefix, process.platform === 'win32' ? '' : 'bin')].every(writable);
export function whyNotByItself(install, { env = process.env, settings = settingsOf(install.runtime) } = {}) {
    if (install.how === 'other')
        return 'it was installed neither with the install script nor with npm install -g';
    if (isOn(env.ASYX_NO_UPGRADES))
        return 'ASYX_NO_UPGRADES blocks every upgrade';
    if (isOff(env.ASYX_AUTO_UPGRADE))
        return 'ASYX_AUTO_UPGRADE turns it off';
    if (!settings.auto)
        return 'turned off with asyx upgrade --auto off';
    if (settings.version)
        return `it stays on ${settings.version}, the exact version chosen, until asyx upgrade is run`;
    if (!writable(fs.existsSync(install.runtime) ? install.runtime : path.dirname(install.runtime)))
        return `${install.runtime} cannot be written`;
    if (install.how === 'npm' && !npmFolderWritable(install))
        return `npm's folder ${install.modules} cannot be written`;
    return null;
}
const ended = (pid) => { if (!Number.isInteger(pid) || pid <= 0)
    return false; try {
    process.kill(pid, 0);
    return false;
}
catch (e) {
    return e.code === 'ESRCH';
} };
export function takeLock(runtime, now = Date.now()) {
    const dir = path.join(runtime, 'lock');
    const owner = path.join(dir, 'owner.json');
    const since = () => { const { at } = readObject(owner); if (Number.isFinite(at))
        return at; try {
        return fs.statSync(dir).mtimeMs;
    }
    catch {
        return now;
    } };
    fs.mkdirSync(runtime, { recursive: true });
    const taken = withFolderLock(() => {
        if (fs.existsSync(dir)) {
            if (now - since() <= LOCK_LEFT_BEHIND && !ended(readObject(owner).pid))
                return false;
            rmSync(dir, { recursive: true, force: true });
        }
        fs.mkdirSync(dir);
        writeWhole(owner, JSON.stringify({ pid: process.pid, at: now }));
        return true;
    }, { dir: runtime });
    return taken ? () => { if (readObject(owner).pid === process.pid)
        rmSync(dir, { recursive: true, force: true }); } : null;
}
const siteOf = (env) => `${env.ASYX_TEST_SITE || 'https://www.asyx.ai'}/releases/cli/`;
async function get(url, minutes = 0.5) {
    let r;
    try {
        r = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(minutes * 60_000) });
    }
    catch {
        stop('asyx.ai could not be reached.', 'unreachable');
    }
    if (r.status === 404) {
        await r.body?.cancel();
        return null;
    }
    if (!r.ok) {
        await r.body?.cancel();
        stop(`asyx.ai answered ${r.status} for ${path.posix.basename(new URL(url).pathname)}.`, 'unreachable');
    }
    return r;
}
async function bodyOf(r, limit, onPiece) {
    const pieces = [];
    let size = 0;
    try {
        for await (const piece of r.body) {
            size += piece.length;
            if (size > limit)
                stop('asyx.ai sent more than the file has.', 'signature_invalid');
            if (onPiece)
                onPiece(piece);
            else
                pieces.push(piece);
        }
    }
    catch (e) {
        if (e instanceof UpgradeStopped || e.code)
            throw e;
        stop('The download from asyx.ai broke off.', 'unreachable');
    }
    return onPiece ? size : Buffer.concat(pieces);
}
async function readChannel(channel, c) {
    const r = await get(`${siteOf(c.env)}${channel}.json`);
    if (!r)
        return null;
    const text = (await bodyOf(r, SMALL_FILE)).toString('utf8');
    let s;
    try {
        s = checkChannel(text, { product: 'asyx', channel, lastNumber: stateOf(c.install.runtime).numbers?.[channel] ?? 0, now: c.now(), keys: c.keys, testKeys: c.testKeys });
    }
    catch (e) {
        if (e.code !== 'channel_expired')
            throw e;
        stop(`The ${channel} channel is past its end date, so nothing is upgraded by channel until Asyx renews it. What is installed goes on working, and asyx upgrade <version> still takes a version by its number.`, 'channel_expired');
    }
    if (!c.dryRun)
        saveState(c.install.runtime, { numbers: { ...stateOf(c.install.runtime).numbers, [channel]: s.number } });
    return s.version;
}
async function readRelease(version, c) {
    const base = `${siteOf(c.env)}${version}/asyx-${version}`;
    const [file, sig] = await Promise.all([get(`${base}.json`), get(`${base}.json.sig.json`)]);
    if (!file || !sig)
        stop(`Asyx has no release ${version}.`, 'no_release');
    const bytes = await bodyOf(file, SMALL_FILE);
    const s = checkSigned((await bodyOf(sig, SMALL_FILE)).toString('utf8'), { product: 'asyx', kinds: ['release', 'replacement'], keys: c.keys, testKeys: c.testKeys });
    if (s.version !== version || s.sha256 !== sha256(bytes))
        stop(`The release file of asyx ${version} is not the one Asyx signed.`, 'signature_invalid');
    const system = `${process.platform}-${process.arch}`;
    const archive = JSON.parse(bytes.toString('utf8')).archives?.find((a) => a.system === system);
    if (!archive || archive.name !== `asyx-${version}-${system}.${process.platform === 'win32' ? 'zip' : 'tar.gz'}`)
        stop(`asyx ${version} has no archive for this computer (${system}).`, 'no_release');
    return archive;
}
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : ['/usr/bin/tar', '/bin/tar'].find((f) => fs.existsSync(f)) ?? '/usr/bin/tar';
const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => { execFile(cmd, args, { encoding: 'utf8', timeout: 5 * 60_000, windowsHide: true, ...opts }, (e, out) => (e ? reject(e) : resolve(out))); });
async function isRight(dir, version, env) {
    try {
        const out = await run(nodesOf(dir)[process.platform === 'win32' ? 1 : 0], [path.join(dir, 'lib', 'node_modules', 'asyx', 'bin', 'asyx.js'), '--version'], { env: { ...env, ASYX_AUTO_UPGRADE: 'off' } });
        return out.trim() === `asyx ${version}`;
    }
    catch {
        return false;
    }
}
async function moveFolder(from, to) {
    if (process.platform !== 'win32')
        return run('/bin/mv', [from, to]);
    for (let tries = 40;; tries--) {
        try {
            return await run(path.join(path.dirname(TAR), 'cmd.exe'), ['/d', '/v:off', '/c', 'move "%ASYX_MOVE_FROM%" "%ASYX_MOVE_TO%"'], { env: { ...process.env, ASYX_MOVE_FROM: from, ASYX_MOVE_TO: to }, windowsVerbatimArguments: true });
        }
        catch (e) {
            if (tries <= 1)
                throw e;
            await new Promise((ok) => { setTimeout(ok, 250); });
        }
    }
}
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
async function fetchVersion(version, c) {
    const { runtime } = c.install;
    const dir = path.join(runtime, 'versions', version);
    if (await isRight(dir, version, c.env))
        return;
    const archive = await readRelease(version, c);
    const work = path.join(runtime, `.work-${process.pid}`);
    for (const f of fs.readdirSync(runtime))
        if (/^\.work-\d+$/.test(f) && ended(Number(f.slice(6))))
            rmSync(path.join(runtime, f), { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(path.join(work, 'version'), { recursive: true });
    try {
        c.say(`Getting asyx ${version}...`);
        const r = await get(`${siteOf(c.env)}${version}/${archive.name}`, 30);
        if (!r)
            stop(`${archive.name} is missing at asyx.ai.`, 'no_release');
        const file = path.join(work, archive.name);
        const hash = createHash('sha256');
        const fd = fs.openSync(file, 'w');
        let size;
        try {
            size = await bodyOf(r, archive.size, (piece) => { hash.update(piece); fs.writeSync(fd, piece); });
        }
        finally {
            fs.closeSync(fd);
        }
        if (size !== archive.size || hash.digest('hex') !== archive.sha256)
            stop(`The download ${archive.name} is not the file Asyx released, so it was deleted.`, 'signature_invalid');
        await run(TAR, [process.platform === 'win32' ? '-xf' : '-xzf', file, '-C', path.join(work, 'version'), '--strip-components', '1']).catch(() => stop(`${archive.name} could not be unpacked. Is the disk full?`));
        if (!await isRight(path.join(work, 'version'), version, c.env))
            stop(`asyx ${version} does not start on this computer.`);
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        rmSync(dir, REMOVE);
        await moveFolder(path.join(work, 'version'), dir);
    }
    finally {
        rmSync(work, REMOVE);
    }
}
function pointAt(version, c) {
    const { runtime } = c.install;
    const from = currentOf(c.install);
    if (from === version)
        return;
    saveState(runtime, { back: { at: version, to: from } });
    writeWhole(path.join(runtime, 'current'), `${version}\n`);
}
function npmOf({ modules }) {
    const node = fs.realpathSync(process.execPath);
    const cli = [modules, path.join(path.dirname(node), '..', 'lib', 'node_modules'), path.join(path.dirname(node), 'node_modules')].map((d) => path.join(d, 'npm', 'bin', 'npm-cli.js')).find((f) => fs.existsSync(f));
    return cli ? [process.execPath, [cli]] : ['npm', []];
}
const npmLine = (version) => `npm install -g asyx@${version}`;
const npmLineToRun = (version) => `${npmWord()} install -g asyx@${version}`;
async function npmInstall(version, c) {
    const { install } = c;
    if (!npmFolderWritable(install))
        stop(`npm's folder ${install.modules} cannot be written by you, so asyx was not upgraded. ${process.platform === 'win32' ? 'Run this line in a window opened as administrator:\n  ' : 'Run this line:\n  sudo '}${npmLineToRun(version)}`, 'npm_folder');
    const [cmd, before] = npmOf(install);
    c.say(`Running ${npmLine(version)}`);
    const code = await new Promise((resolve) => {
        const p = spawn(cmd, [...before, 'install', '-g', `asyx@${version}`, '--prefix', install.prefix], { stdio: ['ignore', 'ignore', c.quiet ? 'ignore' : 'inherit'], env: c.env, cwd: os.homedir(), windowsHide: true, shell: cmd === 'npm' && process.platform === 'win32' });
        p.on('error', () => resolve(1));
        p.on('close', resolve);
    });
    if (code !== 0 || currentOf(install) !== version)
        stop(`npm did not install asyx ${version}. To see why, run: ${npmLineToRun(version)}`, 'npm_failed');
}
const take = async (version, c) => {
    if (c.install.how === 'npm')
        return npmInstall(version, c);
    await fetchVersion(version, c);
    c.beforeChange?.();
    return pointAt(version, c);
};
const fromNextStart = (c) => (c.install.how === 'npm' ? '' : ' A tunnel that is running keeps its version; the new one is used from the next start.');
async function byChannel(c) {
    const { channel, hold } = settingsOf(c.install.runtime);
    const chosen = c.channel ?? channel;
    const target = await readChannel(chosen, c);
    const current = currentOf(c.install);
    if (!target)
        return `The ${chosen} channel has no release yet; asyx stays on ${current}.`;
    if (target === current)
        return `asyx ${current} is the newest on the ${chosen} channel.`;
    if (!newer(target, current))
        return `The ${chosen} channel is at ${target}; asyx stays on ${current} until the channel passes it.`;
    if (hold && !newer(target, hold))
        return `asyx stays on ${current} after going back from ${hold}, until a release newer than ${hold}. To take ${target} now: asyx upgrade ${target}`;
    if (c.dryRun)
        return `asyx ${target} would replace ${current} (the ${chosen} channel). Nothing was changed.`;
    await take(target, c);
    return `asyx is upgraded from ${current} to ${target} (the ${chosen} channel).${fromNextStart(c)}`;
}
async function byVersion(version, c) {
    const current = currentOf(c.install);
    if (c.dryRun) {
        if (c.install.how === 'script')
            await readRelease(version, c);
        return version === current ? `asyx ${version} runs already and would stay until asyx upgrade is run. Nothing was changed.` : `asyx ${version} would replace ${current}. Nothing was changed.`;
    }
    if (version !== current)
        await take(version, c);
    saveSettings(c.install.runtime, { version, ...(c.install.how === 'script' ? { hold: undefined } : {}) });
    return `${version === current ? `asyx ${version} runs already` : `asyx is changed from ${current} to ${version}`}, and stays on it until asyx upgrade is run.${version === current ? '' : fromNextStart(c)}`;
}
async function goBack(c) {
    const { install } = c;
    if (install.how === 'npm')
        stop('This asyx was installed with npm, which keeps no earlier version. To take one: asyx upgrade <version>', 'npm');
    const current = currentOf(install);
    const { back } = stateOf(install.runtime);
    const folder = path.join(install.runtime, 'versions');
    const older = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((v) => VERSION_RE.test(v) && newer(current, v)).sort((a, b) => (newer(a, b) ? -1 : 1));
    const candidates = [...new Set([...(back?.at === current && older.includes(back.to) ? [back.to] : []), ...older])];
    let to;
    for (const v of candidates)
        if (!to && await isRight(path.join(folder, v), v, c.env))
            to = v;
    if (!to)
        stop('There is no earlier version of asyx on this computer.', 'no_earlier');
    if (c.dryRun)
        return `asyx would go back from ${current} to ${to}. Nothing was changed.`;
    const { hold } = settingsOf(install.runtime);
    saveSettings(install.runtime, { version: undefined, hold: hold && newer(hold, current) ? hold : current });
    pointAt(to, c);
    return `asyx goes back from ${current} to ${to}, and stays there until a release newer than ${settingsOf(install.runtime).hold}.${fromNextStart(c)}`;
}
const context = (over) => ({ install: installOf(), env: process.env, now: () => Date.now(), say: () => { }, ...over });
export async function upgradeNow(want = {}, over = {}) {
    const c = context(over);
    const { runtime } = c.install;
    if (want.auto !== undefined) {
        if (c.dryRun)
            return `asyx would ${want.auto ? '' : 'no longer '}upgrade by itself. Nothing was changed.`;
        saveSettings(runtime, { auto: want.auto });
        const why = want.auto && whyNotByItself(c.install, { env: c.env });
        if (why)
            return `The setting is on, and asyx still does not upgrade by itself: ${why}.`;
        return want.auto ? 'asyx upgrades by itself again.' : 'asyx no longer upgrades by itself. To upgrade: asyx upgrade';
    }
    if (isOn(c.env.ASYX_NO_UPGRADES))
        stop(BLOCKED, 'blocked');
    if (c.install.how === 'other')
        stop('This asyx was installed neither with the install script nor with npm install -g, so upgrade it the way it was installed.', 'other');
    const free = c.dryRun ? () => { } : takeLock(runtime, c.now());
    if (!free)
        stop('Another upgrade of asyx is running on this computer. Run this again in a moment.', 'locked');
    process.once('exit', free);
    try {
        if (want.back)
            return await goBack(c);
        if (want.version)
            return await byVersion(want.version, c);
        if (!c.dryRun)
            saveSettings(runtime, { ...(want.channel ? { channel: want.channel } : {}), version: undefined });
        const said = await byChannel({ ...c, channel: want.channel });
        const { hold } = settingsOf(runtime);
        if (!c.dryRun && c.install.how === 'script' && hold && !newer(hold, currentOf(c.install)))
            saveSettings(runtime, { hold: undefined });
        return said;
    }
    finally {
        process.off('exit', free);
        free();
    }
}
const isDue = (last, now) => !(Number.isFinite(last?.at) && last.at <= now && now - last.at < DAY);
export function startDailyCheck(argv, { stderr = process.stderr, spawnImpl = spawn, ...over } = {}) {
    try {
        const c = context(over);
        const { install } = c;
        if (['upgrade', 'uninstall'].includes(argv[0]) || install.how === 'other' || whyNotByItself(install, c))
            return false;
        const last = stateOf(install.runtime).checks?.[install.how];
        if (!isDue(last, c.now()))
            return false;
        if (last?.code === 'channel_expired' && stderr.isTTY && !argv.includes('--json'))
            stderr.write(`${last.says}\n`);
        const p = spawnImpl(process.execPath, [...process.execArgv, path.join(path.dirname(HERE), 'upgrade-check.js')], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.homedir(), env: c.env });
        p.on('error', () => { });
        p.unref();
        return true;
    }
    catch {
        return false;
    }
}
export async function dailyCheck(over = {}) {
    const c = context({ quiet: true, ...over });
    const { install } = c;
    if (whyNotByItself(install, c))
        return null;
    const free = takeLock(install.runtime, c.now());
    if (!free)
        return null;
    process.once('exit', free);
    const note = (code, says) => { const check = { at: started, code, says }; saveState(install.runtime, { checks: { ...stateOf(install.runtime).checks, [install.how]: check } }); return check; };
    const started = c.now();
    try {
        if (!isDue(stateOf(install.runtime).checks?.[install.how], started))
            return null;
        note('stopped', 'The check did not finish.');
        const chosen = JSON.stringify(settingsOf(install.runtime));
        c.beforeChange = () => { if (whyNotByItself(install, c) || JSON.stringify(settingsOf(install.runtime)) !== chosen)
            stop('The settings changed during the check, so nothing was changed.', 'settings_changed'); };
        try {
            return note('ok', await byChannel(c));
        }
        catch (e) {
            return note(e.code || 'failed', e.message.split('\n')[0]);
        }
    }
    finally {
        process.off('exit', free);
        free();
    }
}
const HOW = { script: 'installed with the install script', npm: 'installed with npm' };
export function statusLines(over = {}) {
    const c = context(over);
    const { install } = c;
    const settings = settingsOf(install.runtime);
    const running = install.version;
    const next = install.how === 'other' ? running : currentOf(install);
    const out = [`asyx:                  ${running}, ${HOW[install.how] ?? 'installed another way'}${next === running ? '' : ` (${next} from the next start)`}`];
    if (install.how === 'other')
        return [...out, `Upgrades by itself:    no: ${whyNotByItself(install, c)}`];
    const why = whyNotByItself(install, c);
    const last = stateOf(install.runtime).checks?.[install.how];
    const held = settings.hold && newer(settings.hold, next);
    out.push(`Channel:               ${settings.channel}`);
    out.push(`Upgrades by itself:    ${why ? `no: ${why}` : held ? `not now: it went back from ${settings.hold} and stays on ${next} until a release newer than ${settings.hold}` : 'yes'}`);
    if (last)
        out.push(`Last check:            ${new Date(last.at).toISOString().slice(0, 16).replace('T', ' ')} UTC. ${last.says}`);
    return out;
}
