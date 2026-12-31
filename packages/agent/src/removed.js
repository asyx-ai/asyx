'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { asyxFolder, withFolderLock, writeSafely } = require('./folder.js');
const { rmSync } = require('./remove.js');
const { AsyxAgentError, MESSAGES } = require('./errors.js');
const REMOVED = Object.freeze(['app_removed', 'agent_removed']);
const FILE = 'removed.json';
const AGENT_ID = /^agent_[0-9A-F]{12}$/;
const placeOf = (home) => path.join(asyxFolder(home), 'old', 'agents');
const isDir = (p) => { try {
    return fs.statSync(p).isDirectory();
}
catch {
    return false;
} };
function removedCode(id, home = os.homedir()) {
    if (typeof id !== 'string' || !AGENT_ID.test(id))
        return null;
    const dir = path.join(placeOf(home), id);
    if (!fs.existsSync(dir))
        return null;
    try {
        const { code } = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
        return REMOVED.includes(code) ? code : 'agent_removed';
    }
    catch {
        return 'agent_removed';
    }
}
const removedError = (code) => new AsyxAgentError('refused', MESSAGES[code], { reason: code, asyxCode: code });
function refuseIfRemoved(id, home) {
    const code = removedCode(id, home);
    if (code)
        throw removedError(code);
}
function moveToRemoved(id, code, { home = os.homedir(), at = new Date() } = {}) {
    if (!AGENT_ID.test(id) || !REMOVED.includes(code))
        return null;
    const from = path.join(asyxFolder(home), 'agents', id);
    return withFolderLock(() => {
        if (!isDir(from))
            return null;
        const when = at.toISOString();
        const place = placeOf(home);
        fs.mkdirSync(place, { recursive: true, mode: 0o700 });
        let to = path.join(place, id);
        if (fs.existsSync(to))
            to = path.join(to, `again-${when.replace(/[:.]/g, '-')}`);
        let before = null;
        try {
            before = fs.readFileSync(path.join(from, FILE));
        }
        catch { }
        try {
            writeSafely(path.join(from, FILE), `${JSON.stringify({ code, at: when }, null, 2)}\n`);
            fs.renameSync(from, to);
        }
        catch (e) {
            try {
                if (before)
                    writeSafely(path.join(from, FILE), before);
                else
                    rmSync(path.join(from, FILE), { force: true });
            }
            catch { }
            throw e;
        }
        return to;
    }, { dir: asyxFolder(home) });
}
async function forAgent(id, home, run) {
    refuseIfRemoved(id, home);
    try {
        const given = await run();
        refuseIfRemoved(id, home);
        return given;
    }
    catch (e) {
        refuseIfRemoved(id, home);
        if (REMOVED.includes(e?.asyxCode)) {
            try {
                moveToRemoved(id, e.asyxCode, { home });
            }
            catch { }
        }
        throw e;
    }
}
module.exports = { REMOVED, removedCode, refuseIfRemoved, moveToRemoved, forAgent };
