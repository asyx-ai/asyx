'use strict';
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { readComputer } = require('./computer.js');
const { createIdentity, connectsAs, keptHere, SAYS_NOTHING } = require('./create.js');
const { askOnce, within } = require('./connection.js');
const { problem, refusalFrom } = require('./errors.js');
const ASK_TIMEOUT_MS = 60_000;
const WAIT_MS = 20_000;
const SERVICE = Object.freeze({
    folder: 'services', word: 'service', idField: 'serviceId', op: 'create_service', once: true, noAnswer: 'no_answer_onty',
    exists: 'service_exists',
    gone: 'service_id_taken',
    saysNothing: [...SAYS_NOTHING, 'invalid_name'],
    keep: ({ ref, name }) => ({ ref, name: name ?? null }),
    send: ({ ref, name }) => ({ ref, ...(name === undefined ? {} : { name }) }),
    fits: (kept, asked) => kept.ref === asked.ref,
    stored: (data, kept) => ({ kind: 'onty', ref: kept.ref }),
    given: (data, stored) => ({ ref: stored.ref, agents: Array.isArray(data.agents) ? data.agents.filter((a) => typeof a === 'string') : [] }),
    lacks: { identity: 'service_not_here', key: 'key_missing', files: 'service_files_missing' },
    refusal: (data) => (data.error === 'service_exists' ? problem('key_missing', { reason: data.error, serviceId: data.serviceId }) : null),
});
async function createService({ ref, name, ...options } = {}) {
    if (typeof ref !== 'string')
        throw new TypeError('createService needs ref, Onty\'s own id for this installation');
    return createIdentity(SERVICE, { ref, name }, options);
}
async function listServices({ home = os.homedir() } = {}) {
    const { id: computerId } = readComputer(home);
    return keptHere(SERVICE, home).filter(({ kept }) => !computerId || kept.computerId === computerId).map(({ id, dir, kept }) => ({
        id, ref: kept.ref, name: kept.name ?? null, state: kept.status === 'active' ? 'made' : 'not_finished', computerId: kept.computerId, dir,
    }));
}
const turns = new Map();
async function askAsOnty({ id, command, message = {}, home = os.homedir(), timeoutMs = ASK_TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport } = {}, noAnswer = 'no_answer_asked') {
    if (!/^[a-z_]{1,40}$/.test(command ?? ''))
        throw new TypeError('askAsService needs command, small letters and underscores');
    const deadline = Date.now() + timeoutMs;
    const identity = connectsAs(SERVICE, id, home);
    const before = turns.get(identity.keyPath) ?? Promise.resolve();
    let leave;
    const mine = new Promise((r) => { leave = r; });
    const turn = before.then(() => mine);
    turns.set(identity.keyPath, turn);
    turn.then(() => { if (turns.get(identity.keyPath) === turn)
        turns.delete(identity.keyPath); });
    try {
        if ((await within(before, deadline - Date.now())).late)
            throw problem(noAnswer);
        const data = await askOnce(identity, command, { requestId: `service-${randomUUID()}`, ...message }, { transport, deadline, waitMs: waitForAgentsMs, onWait, stopped: 'service_stopped' });
        if (!data)
            throw problem(noAnswer);
        if (data.ok !== true)
            throw refusalFrom(data);
        return data;
    }
    finally {
        leave();
    }
}
const askAsService = async (options) => askAsOnty(options);
module.exports = { createService, listServices, askAsService, askAsOnty };
