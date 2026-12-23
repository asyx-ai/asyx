'use strict';
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { AGENT, connectsAs } = require('./create.js');
const { askOnce, within } = require('./connection.js');
const { inTurn } = require('./turns.js');
const { settle } = require('./renew.js');
const { problem, refusalFrom } = require('./errors.js');
const TIMEOUT_MS = 60_000;
const WAIT_MS = 20_000;
const PASSING = ['internal_error', 'create_in_progress'];
const held = new Map();
const asking = new Map();
const FIELDS = ['agentId', 'serviceId', 'token', 'expiresAt', 'renewAt'];
async function ask(agentId, { home, transport, deadline, waitMs, onWait }) {
    connectsAs(AGENT, agentId, home);
    const data = await inTurn(home, agentId, { deadline, noAnswer: 'no_answer_asked' }, async () => {
        await settle(AGENT, { home, transport, deadline }, agentId);
        return askOnce(connectsAs(AGENT, agentId, home), 'token', { requestId: `agent-${randomUUID()}` }, { transport, deadline, waitMs, onWait, stopped: AGENT.stopped });
    });
    if (!data)
        throw problem('no_answer_asked');
    if (data.ok !== true)
        throw refusalFrom(data);
    const whole = FIELDS.every((f) => typeof data[f] === 'string' && data[f]) && data.agentId === agentId && Number.isFinite(Date.parse(data.expiresAt)) && Number.isFinite(Date.parse(data.renewAt));
    if (!whole)
        throw problem('bad_answer');
    return Object.fromEntries(FIELDS.map((f) => [f, data[f]]));
}
async function renew(key, agentId, options) {
    try {
        const given = await ask(agentId, options);
        held.set(key, given);
        return given;
    }
    catch (e) {
        if (e.code === 'agent_stopped' || (e.reason && !PASSING.includes(e.reason)))
            held.delete(key);
        throw e;
    }
    finally {
        asking.delete(key);
    }
}
async function getToken(agentId, { home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport } = {}) {
    const key = JSON.stringify([home, agentId]);
    const before = (time) => { const t = held.get(key); return t && Date.now() < Date.parse(t[time]) ? { ...t } : null; };
    const now = before('renewAt');
    if (now)
        return now;
    const deadline = Date.now() + timeoutMs;
    const last = asking.get(key);
    if (last && Date.now() >= last.deadline)
        await within(last.given, deadline - Date.now());
    if (!asking.has(key))
        asking.set(key, { deadline, given: renew(key, agentId, { home, transport, deadline, waitMs: waitForAgentsMs, onWait }) });
    const r = await within(asking.get(key).given, deadline - Date.now());
    if (r.value)
        return { ...r.value };
    const error = r.error || problem('no_answer_asked');
    const still = error.code === 'unreachable' ? before('expiresAt') : null;
    if (still)
        return still;
    throw error;
}
module.exports = { getToken };
