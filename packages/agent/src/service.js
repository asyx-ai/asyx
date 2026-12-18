'use strict';
const os = require('node:os');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { readComputer } = require('./computer.js');
const { createIdentity, keptHere, hasKey, usable, SAYS_NOTHING } = require('./create.js');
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
async function askAsService({ id, command, message = {}, home = os.homedir(), timeoutMs = ASK_TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport } = {}) {
    if (!/^[a-z_]{1,40}$/.test(command ?? ''))
        throw new TypeError('askAsService needs command, small letters and underscores');
    const deadline = Date.now() + timeoutMs;
    const found = keptHere(SERVICE, home).find((o) => o.id === id && o.kept.status === 'active');
    if (!found)
        throw problem('service_not_here');
    const file = (name) => path.join(found.dir, name);
    if (!hasKey(found.dir))
        throw problem('key_missing', { serviceId: id });
    if (!['manifest.json', 'device.pem.crt', 'AmazonRootCA1.pem'].every((name) => usable(found.dir, name)))
        throw problem('service_files_missing');
    const { endpoint } = JSON.parse(readFileSync(file('manifest.json'), 'utf8'));
    const identity = { id, endpoint, caPath: file('AmazonRootCA1.pem'), certPath: file('device.pem.crt'), keyPath: file('private.pem.key') };
    const before = turns.get(found.dir) ?? Promise.resolve();
    let leave;
    const mine = new Promise((r) => { leave = r; });
    const turn = before.then(() => mine);
    turns.set(found.dir, turn);
    turn.then(() => { if (turns.get(found.dir) === turn)
        turns.delete(found.dir); });
    try {
        if ((await within(before, deadline - Date.now())).late)
            throw problem('no_answer_asked');
        const data = await askOnce(identity, command, { requestId: `service-${randomUUID()}`, ...message }, { transport, deadline, waitMs: waitForAgentsMs, onWait });
        if (!data)
            throw problem('no_answer_asked');
        if (data.ok !== true)
            throw refusalFrom(data);
        return data;
    }
    finally {
        leave();
    }
}
module.exports = { createService, listServices, askAsService };
