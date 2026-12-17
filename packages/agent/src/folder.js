'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { AsyxAgentError } = require('./errors.js');
const LOCK = '.lock';
const STALE_MS = 10_000;
const WAIT_MS = 20_000;
const asyxFolder = (home = os.homedir()) => path.join(home, '.asyx');
const pause = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const read = (file) => { try {
    return fs.readFileSync(file, 'utf8');
}
catch {
    return null;
} };
const inUse = (e) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);
const ageOf = (file) => { try {
    return Date.now() - fs.statSync(file).mtimeMs;
}
catch {
    return -1;
} };
const unlink = (file) => { try {
    fs.unlinkSync(file);
}
catch { } };
function breakStale(lock) {
    if (ageOf(lock) < STALE_MS)
        return;
    const guard = `${lock}.break`;
    try {
        fs.writeFileSync(guard, '', { flag: 'wx', mode: 0o600 });
    }
    catch {
        if (ageOf(guard) >= STALE_MS)
            unlink(guard);
        return;
    }
    try {
        if (ageOf(lock) >= STALE_MS)
            unlink(lock);
    }
    finally {
        unlink(guard);
    }
}
const held = new Set();
function withFolderLock(write, { dir = asyxFolder(), waitMs = WAIT_MS } = {}) {
    const lock = path.join(dir, LOCK);
    if (held.has(lock))
        return write();
    const mine = `${process.pid} ${randomBytes(8).toString('hex')}\n`;
    const until = Date.now() + waitMs;
    let locked = false;
    for (;;) {
        try {
            fs.writeFileSync(lock, mine, { flag: 'wx', mode: 0o600 });
            locked = true;
            break;
        }
        catch (e) {
            if (e.code === 'ENOENT') {
                fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
                continue;
            }
            if (e.code !== 'EEXIST' && !inUse(e))
                break;
            if (Date.now() >= until)
                throw new AsyxAgentError('folder_busy', `Another asyx command is writing in ${dir}. Try again in a moment.`);
            if (e.code === 'EEXIST')
                breakStale(lock);
            pause(10 + Math.floor(Math.random() * 20));
        }
    }
    held.add(lock);
    try {
        return write();
    }
    finally {
        held.delete(lock);
        if (locked && read(lock) === mine)
            unlink(lock);
    }
}
function writeSafely(file, text, { mode = 0o600 } = {}) {
    let target = file;
    try {
        target = fs.realpathSync(file);
    }
    catch { }
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}-${randomBytes(6).toString('hex')}`);
    try {
        fs.writeFileSync(tmp, text, { flag: 'wx', mode });
        for (let i = 0;; i += 1) {
            try {
                fs.renameSync(tmp, target);
                break;
            }
            catch (e) {
                if (!inUse(e) || i >= 50)
                    throw e;
                pause(20);
            }
        }
    }
    catch (e) {
        try {
            fs.unlinkSync(tmp);
        }
        catch { }
        throw e;
    }
}
module.exports = { asyxFolder, withFolderLock, writeSafely };
