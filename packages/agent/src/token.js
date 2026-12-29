'use strict';
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { AGENT, connectsAs } = require('./create.js');
const { askOnce, within } = require('./connection.js');
const { inTurn } = require('./turns.js');
const { settle } = require('./renew.js');
const { problem, refusalFrom } = require('./errors.js');
const { forAgent, refuseIfRemoved } = require('./removed.js');
const TIMEOUT_MS = 60_000;
const WAIT_MS = 20_000;
const PASSING = ['internal_error', 'create_in_progress'];
const held = new Map();
const asking = new Map();
const FIELDS = ['agentId', 'appId', 'token', 'expiresAt', 'renewAt'];
const USAGE_FIELDS = ['format', 'projects', 'database'];
const MAX_SIZES = 1000;
const wholeMb = (v) => Number.isInteger(v) && v >= 0 && v <= 1e9;
function usageOf(usage) {
    const wrong = (field, words) => { throw new TypeError(`getToken needs ${field} ${words}`); };
    if (usage === null || typeof usage !== 'object' || Array.isArray(usage))
        wrong('usage', 'as { format: 1, projects: [<MB>, ...], database: <MB> }');
    const other = Object.keys(usage).find((k) => !USAGE_FIELDS.includes(k));
    if (other !== undefined)
        wrong(`usage.${other}`, 'left out: usage has only format, projects and database');
    const { format, projects, database } = usage;
    if (format !== 1)
        wrong('usage.format', 'to be 1');
    if (!Array.isArray(projects) || projects.length > MAX_SIZES || !Array.from(projects).every(wholeMb))
        wrong('usage.projects', `to be a list of at most ${MAX_SIZES} sizes in whole MB`);
    if (!wholeMb(database))
        wrong('usage.database', 'to be a size in whole MB');
    return { format, projects: [...projects], database };
}
async function ask(agentId, { usage, visit, home, transport, deadline, waitMs, onWait }) {
    connectsAs(AGENT, agentId, home);
    const to = visit && { app: await visit.appId(), door: visit.address };
    const data = await inTurn(home, agentId, { deadline, noAnswer: 'no_answer_asked' }, async () => {
        await settle(AGENT, { home, transport, deadline }, agentId);
        return askOnce(connectsAs(AGENT, agentId, home), 'token', { requestId: `agent-${randomUUID()}`, ...(usage && { usage }), ...to }, { transport, deadline, waitMs, onWait, stopped: AGENT.stopped });
    });
    if (!data)
        throw problem('no_answer_asked');
    if (data.ok !== true)
        throw refusalFrom(data);
    const whole = FIELDS.every((f) => typeof data[f] === 'string' && data[f]) && data.agentId === agentId && Number.isFinite(Date.parse(data.expiresAt)) && Number.isFinite(Date.parse(data.renewAt));
    if (!whole || (to && (data.appId !== to.app || data.door !== to.door)))
        throw problem('bad_answer');
    const given = Object.fromEntries(FIELDS.map((f) => [f, data[f]]));
    if (typeof data.name === 'string')
        Object.assign(given, { name: data.name, slug: typeof data.slug === 'string' ? data.slug : null });
    if (usage && ['taken', 'refused'].includes(data.usage))
        given.usage = data.usage;
    return given;
}
async function renew(key, agentId, options) {
    try {
        const given = await forAgent(agentId, options.home, () => ask(agentId, options));
        const { usage: _, ...token } = given;
        for (const [k, t] of held)
            if (Date.now() >= Date.parse(t.expiresAt))
                held.delete(k);
        held.set(key, token);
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
async function getToken(agentId, { usage, ...options } = {}) {
    return heldOrAsked(agentId, { ...options, usage: usage === undefined ? undefined : usageOf(usage) });
}
const visitKey = (home, agentId, address) => JSON.stringify([home, agentId, address]);
const visitToken = (agentId, address, appId, options) => heldOrAsked(agentId, { ...options, usage: undefined, visit: { address, appId } });
function forgetVisit(agentId, address, home, token) {
    const key = visitKey(home, agentId, address);
    if (held.get(key)?.token === token)
        held.delete(key);
}
async function heldOrAsked(agentId, { usage: sent, visit, home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport }) {
    const key = visit ? visitKey(home, agentId, visit.address) : JSON.stringify([home, agentId]);
    const here = () => { try {
        refuseIfRemoved(agentId, home);
    }
    catch (e) {
        held.delete(key);
        throw e;
    } };
    here();
    const before = (time) => { const t = held.get(key); return t && Date.now() < Date.parse(t[time]) ? { ...t } : null; };
    const now = before('renewAt');
    if (now)
        return now;
    const deadline = Date.now() + timeoutMs;
    const last = asking.get(key);
    if (last && Date.now() >= last.deadline)
        await within(last.given, deadline - Date.now());
    if (!asking.has(key))
        asking.set(key, { deadline, given: renew(key, agentId, { usage: sent, visit, home, transport, deadline, waitMs: waitForAgentsMs, onWait }) });
    const r = await within(asking.get(key).given, deadline - Date.now());
    if (r.value)
        return { ...r.value };
    if (!r.error)
        here();
    const error = r.error || problem('no_answer_asked');
    const still = error.code === 'unreachable' ? before('expiresAt') : null;
    if (still)
        return still;
    throw error;
}
module.exports = { TIMEOUT_MS, getToken, visitToken, forgetVisit };
