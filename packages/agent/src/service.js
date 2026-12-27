'use strict';
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { readComputer } = require('./computer.js');
const { AGENT, createIdentity, connectsAs, keptHere, newKey, hasKey, SAYS_NOTHING } = require('./create.js');
const fs = require('node:fs');
const path = require('node:path');
const { askOnce, openLink } = require('./connection.js');
const { withFolderLock, asyxFolder } = require('./folder.js');
const { inTurn } = require('./turns.js');
const { renew, rekey, settle, newKeysFor, SETTLE_MS } = require('./renew.js');
const { chipKeyWorks } = require('./keys.js');
const { FORM_OF, checkForm, placeOf, placeNamed } = require('./app-key.js');
const { AsyxAgentError, problem, refusalFrom } = require('./errors.js');
const { moveToRemoved } = require('./removed.js');
const ASK_TIMEOUT_MS = 60_000;
const REMOVE_TIMEOUT_MS = 20_000;
const WAIT_MS = 20_000;
const APP = Object.freeze({
    folder: 'apps', word: 'app', idField: 'appId', op: 'create_app', once: true, noAnswer: 'no_answer_onty',
    keyChoice: true,
    asksApproval: true,
    exists: 'app_exists',
    gone: 'app_id_taken',
    saysNothing: [...SAYS_NOTHING, 'invalid_name'],
    owns: (kept) => kept.acceptsAgents === true,
    keep: ({ ref, name, place }) => ({ acceptsAgents: true, ref, name: name ?? null, keyForm: FORM_OF[place] }),
    send: ({ ref, name }) => ({ ref, ...(name === undefined ? {} : { name }) }),
    fits: (kept, asked) => kept.ref === asked.ref,
    stored: (data, kept) => ({ acceptsAgents: true, ref: kept.ref, ...(kept.keyForm === undefined ? {} : { keyForm: kept.keyForm }) }),
    given: (data, stored) => ({ ref: stored.ref, agents: Array.isArray(data.agents) ? data.agents.filter((a) => typeof a === 'string') : [] }),
    lacks: { identity: 'app_not_here', key: 'key_missing', files: 'app_files_missing', nothing: 'app_key_here' }, stopped: 'app_stopped',
    refusal: (data) => (data.error === 'app_exists' ? problem('key_missing', { reason: data.error, appId: data.appId }) : null),
});
async function createApp({ ref, name, acceptsAgents, key, ...options } = {}) {
    if (typeof ref !== 'string')
        throw new TypeError('createApp needs ref, Onty\'s own id for this installation');
    if (acceptsAgents !== true)
        throw new TypeError('createApp makes an app that accepts agents: give acceptsAgents: true');
    const named = placeNamed(key, 'createApp');
    const home = options.home ?? os.homedir();
    const inPlace = (same) => {
        const made = same.filter(({ kept }) => kept.status === 'active');
        const other = named && (made.length ? made : same).find(({ dir }) => placeOf(dir) !== named);
        if (other)
            throw inOtherPlace(other, key);
        return made;
    };
    const asked = { ref, name, place: named ?? 'file', inPlace };
    const computer = readComputer(home);
    if (computer.setUp && computer.complete) {
        const same = keptHere(APP, home).filter(({ kept }) => kept.computerId === computer.id && kept.ref === ref);
        for (const { id, dir } of same)
            checkForm(id, dir);
        const made = inPlace(same);
        if (asked.place === 'enclave' && !made.some(({ dir }) => hasKey(dir)))
            asked.made = [await newKey(APP, home, 'enclave')];
    }
    return createIdentity(APP, asked, options);
}
function inOtherPlace({ id, dir, kept }, key) {
    const has = `This app is on this computer already (${id}), with its key in ${key === 'chip' ? 'a file' : "the Mac's chip"}, and creating it again moves no key.`;
    let how = `To move it, run asyx app renew ${id} --key ${key}.`;
    if (kept.status !== 'active')
        how = `Its creation did not end: run asyx app create again without --key, and then asyx app renew ${id} --key ${key}.`;
    else if (!hasKey(dir))
        how = `That key cannot be used here now: asyx app rekey ${id} --key ${key} gives the app a new one. A key that works is moved by asyx app renew ${id} --key ${key}.`;
    return new AsyxAgentError('key_in_other_place', `${has} ${how}`, { appId: id });
}
async function listApps({ home = os.homedir(), timeoutMs = SETTLE_MS, transport } = {}) {
    await settle(APP, { home, transport, deadline: Date.now() + timeoutMs });
    const { id: computerId } = readComputer(home);
    return keptHere(APP, home).filter(({ kept }) => !computerId || kept.computerId === computerId).map(({ id, dir, kept }) => ({
        id, ref: kept.ref, name: kept.name ?? null, hasAddress: false, acceptsAgents: true, state: kept.status === 'active' ? 'made' : 'not_finished', computerId: kept.computerId, dir,
    }));
}
async function askAsOnty({ id, command, message = {}, home = os.homedir(), timeoutMs = ASK_TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport } = {}, noAnswer = 'no_answer_asked') {
    if (!/^[a-z_]{1,40}$/.test(command ?? ''))
        throw new TypeError('askAsApp needs command, small letters and underscores');
    const deadline = Date.now() + timeoutMs;
    connectsAs(APP, id, home);
    return inTurn(home, id, { deadline, noAnswer }, async () => {
        await settle(APP, { home, transport, deadline }, id);
        const data = await askOnce(connectsAs(APP, id, home), command, { requestId: `app-${randomUUID()}`, ...message }, { transport, deadline, waitMs: waitForAgentsMs, onWait, stopped: APP.stopped });
        if (!data)
            throw problem(noAnswer);
        if (data.ok !== true)
            throw refusalFrom(data);
        return data;
    });
}
const askAsApp = async (options) => askAsOnty(options);
const renewApp = async (appId, { key, ...options } = {}) => renew(APP, appId, { ...options, place: placeNamed(key, 'renewApp') });
const worksInChip = async (id, dir) => { try {
    return await chipKeyWorks(id, dir);
}
catch (cause) {
    throw problem('chip_not_available', { cause });
} };
const rekeyApp = async (appId, { home = os.homedir(), key, ...options } = {}) => {
    const place = placeNamed(key, 'rekeyApp');
    let lostInChip = false;
    const found = readComputer(home).setUp && keptHere(APP, home).find((o) => o.id === appId && o.kept.status === 'active');
    if (found) {
        checkForm(appId, found.dir);
        const works = await worksInChip(appId, found.dir).catch((e) => { if (place === 'file')
            return false; throw e; });
        if (works === false && place !== 'file')
            throw Object.assign(problem('key_run_setup'), { appKeyHere: true });
        lostInChip = works === false;
    }
    return rekey(APP, appId, { home, ...options, place, lostInChip });
};
const newKeysForApps = async (options) => newKeysFor(APP, options, async (id, dir, o) => {
    checkForm(id, dir);
    const works = await worksInChip(id, dir);
    if (works === true || (works === null && hasKey(dir)))
        return null;
    return rekey(APP, id, { ...o, lostInChip: works === false });
});
async function removeApp(appId, { home = os.homedir(), timeoutMs = REMOVE_TIMEOUT_MS, transport } = {}) {
    const found = keptHere(APP, home).find((o) => o.id === appId);
    if (!found)
        throw problem('app_not_here');
    const computer = readComputer(home);
    if (!computer.setUp)
        throw problem('not_set_up');
    if (!computer.complete)
        throw problem('incomplete');
    const deadline = Date.now() + timeoutMs;
    const link = await openLink(computer, { transport, deadline, waitForAgentsMs: 0 });
    let data;
    try {
        data = await link.ask('remove_app', { requestId: `app-${randomUUID()}`, appId }, Math.max(0, deadline - Date.now()));
    }
    finally {
        await link.close();
    }
    if (!data)
        throw problem('unreachable');
    if (data.ok !== true)
        throw refusalFrom(data);
    const at = new Date();
    const notMoved = [];
    withFolderLock(() => {
        for (const { id, kept } of keptHere(AGENT, home)) {
            if (kept.appId !== appId && kept.app !== appId)
                continue;
            try {
                moveToRemoved(id, 'app_removed', { home, at });
            }
            catch {
                notMoved.push(id);
            }
        }
        if (!notMoved.length)
            fs.rmSync(found.dir, { recursive: true, force: true });
    }, { dir: asyxFolder(home) });
    if (notMoved.length)
        throw new AsyxAgentError('agents_not_moved', `Asyx removed the app, but the files of ${notMoved.join(', ')} could not be moved to ${path.join(asyxFolder(home), 'old', 'agents')}. Run asyx app remove again to move them.`);
    return { id: appId, name: typeof data.name === 'string' ? data.name : found.kept.name ?? null, state: 'removed', agentsRemoved: Number.isInteger(data.agentsRemoved) ? data.agentsRemoved : 0, dir: found.dir };
}
module.exports = { APP, createApp, listApps, askAsApp, askAsOnty, renewApp, rekeyApp, removeApp, newKeysForApps };
