'use strict';
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { readComputer } = require('./computer.js');
const { createIdentity, connectsAs, keptHere, SAYS_NOTHING } = require('./create.js');
const fs = require('node:fs');
const { askOnce, openLink } = require('./connection.js');
const { withFolderLock, asyxFolder } = require('./folder.js');
const { inTurn } = require('./turns.js');
const { renew, rekey, settle, newKeysFor, SETTLE_MS } = require('./renew.js');
const { chipKeyWorks } = require('./keys.js');
const { problem, refusalFrom } = require('./errors.js');
const ASK_TIMEOUT_MS = 60_000;
const REMOVE_TIMEOUT_MS = 20_000;
const WAIT_MS = 20_000;
const APP = Object.freeze({
    folder: 'apps', word: 'app', idField: 'appId', op: 'create_app', once: true, noAnswer: 'no_answer_onty',
    asksApproval: true,
    exists: 'app_exists',
    gone: 'app_id_taken',
    saysNothing: [...SAYS_NOTHING, 'invalid_name'],
    owns: (kept) => kept.acceptsAgents === true,
    keep: ({ ref, name }) => ({ acceptsAgents: true, ref, name: name ?? null }),
    send: ({ ref, name }) => ({ ref, ...(name === undefined ? {} : { name }) }),
    fits: (kept, asked) => kept.ref === asked.ref,
    stored: (data, kept) => ({ acceptsAgents: true, ref: kept.ref }),
    given: (data, stored) => ({ ref: stored.ref, agents: Array.isArray(data.agents) ? data.agents.filter((a) => typeof a === 'string') : [] }),
    lacks: { identity: 'app_not_here', key: 'key_missing', files: 'app_files_missing', nothing: 'app_key_here' }, stopped: 'app_stopped',
    refusal: (data) => (data.error === 'app_exists' ? problem('key_missing', { reason: data.error, appId: data.appId }) : null),
});
async function createApp({ ref, name, acceptsAgents, ...options } = {}) {
    if (typeof ref !== 'string')
        throw new TypeError('createApp needs ref, Onty\'s own id for this installation');
    if (acceptsAgents !== true)
        throw new TypeError('createApp makes an app that accepts agents: give acceptsAgents: true');
    return createIdentity(APP, { ref, name }, options);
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
const renewApp = async (appId, options) => renew(APP, appId, options);
const rekeyApp = async (appId, { home = os.homedir(), ...options } = {}) => {
    const found = readComputer(home).setUp && keptHere(APP, home).find((o) => o.id === appId && o.kept.status === 'active');
    if (found && (await chipKeyWorks(appId, found.dir)) === false)
        throw Object.assign(problem('key_run_setup'), { appKeyHere: true });
    return rekey(APP, appId, { home, ...options });
};
const newKeysForApps = async (options) => newKeysFor(APP, options);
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
    withFolderLock(() => fs.rmSync(found.dir, { recursive: true, force: true }), { dir: asyxFolder(home) });
    return { id: appId, name: typeof data.name === 'string' ? data.name : found.kept.name ?? null, state: 'removed', agentsRemoved: Number.isInteger(data.agentsRemoved) ? data.agentsRemoved : 0, dir: found.dir };
}
module.exports = { APP, createApp, listApps, askAsApp, askAsOnty, renewApp, rekeyApp, removeApp, newKeysForApps };
