import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeSafely } from '@asyx/agent/folder';
import { newer } from './upgrade.js';
export const LAUNCHER_MARK = '# Written by asyx get onty: asyx\'s own launcher, replaced by asyx when the node or entry it names is gone or older.';
const MAC_LINE = '/usr/bin/curl -fsSL https://www.asyx.ai/install/asyx.sh | /bin/bash';
const LINUX_LINE = 'curl -fsSL https://www.asyx.ai/install/asyx.sh | bash';
export const installLine = (platform = process.platform) => (platform === 'darwin' ? MAC_LINE : LINUX_LINE);
export const GONE_SENTENCE = `The asyx that ~/.local/bin/asyx starts is no longer there: install asyx again with ${installLine()}`;
const OWN_ENTRY = fileURLToPath(new URL('../../bin/asyx.js', import.meta.url));
export const launcherPath = (home = os.homedir()) => path.join(home, '.local', 'bin', 'asyx');
const quoted = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
const unquoted = (s) => (/^'.*'$/s.test(s) ? s.slice(1, -1).replaceAll("'\\''", "'") : null);
export function launcherText({ node = process.execPath, entry = ownEntry() } = {}) {
    return [
        '#!/bin/sh',
        LAUNCHER_MARK,
        `NODE=${quoted(node)}`,
        `ENTRY=${quoted(entry)}`,
        'if [ ! -x "$NODE" ] || [ ! -f "$ENTRY" ]; then',
        `  echo ${quoted(GONE_SENTENCE)} >&2`,
        '  exit 1',
        'fi',
        'exec "$NODE" "$ENTRY" "$@"',
        '',
    ].join('\n');
}
function ownEntry() { try {
    return fs.realpathSync(OWN_ENTRY);
}
catch {
    return OWN_ENTRY;
} }
function versionOf(entry) {
    try {
        const v = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(entry)), 'package.json'), 'utf8')).version;
        return typeof v === 'string' ? v : null;
    }
    catch {
        return null;
    }
}
export function launcherAt(file) {
    let st;
    try {
        st = fs.lstatSync(file);
    }
    catch (e) {
        return e.code === 'ENOENT' ? { kind: 'none' } : { kind: 'other' };
    }
    if (!st.isFile())
        return { kind: 'other' };
    let lines;
    try {
        lines = fs.readFileSync(file, 'utf8').split('\n');
    }
    catch {
        return { kind: 'other' };
    }
    if (lines[1] !== LAUNCHER_MARK)
        return { kind: 'other' };
    const named = (k) => { const l = lines.find((x) => x.startsWith(`${k}=`)); return l ? unquoted(l.slice(k.length + 1)) : null; };
    return { kind: 'own', node: named('NODE'), entry: named('ENTRY') };
}
export function ensureLauncher({ home = os.homedir(), node = process.execPath, entry = ownEntry(), version = versionOf(entry) } = {}) {
    const file = launcherPath(home);
    const at = launcherAt(file);
    if (at.kind === 'other')
        return { action: 'left', file, words: null };
    let action = 'written';
    if (at.kind === 'own') {
        const usable = (p, ok) => { try {
            return Boolean(p) && ok(fs.statSync(p));
        }
        catch {
            return false;
        } };
        const runs = (p) => { try {
            fs.accessSync(p, fs.constants.X_OK);
            return true;
        }
        catch {
            return false;
        } };
        const alive = usable(at.node, (s) => s.isFile()) && runs(at.node) && usable(at.entry, (s) => s.isFile());
        const theirs = alive ? versionOf(at.entry) : null;
        const older = Boolean(alive && version && theirs && newer(version, theirs));
        if (alive && !older)
            return { action: 'kept', file, words: null };
        action = 'replaced';
    }
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
        writeSafely(file, launcherText({ node, entry }), { mode: 0o755 });
    }
    catch (e) {
        return { action: 'failed', file, words: `asyx could not write its launcher at ${file} (${e.code || e.message}); Onty finds asyx on the path instead.` };
    }
    return { action, file, words: action === 'written' ? `asyx is now also at ${file}, so that Onty finds it.` : `asyx's launcher at ${file} now starts this asyx.` };
}
