'use strict';
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { asyxFolder, withFolderLock, writeSafely } = require('./folder.js');
const { readComputer } = require('./computer.js');
const { openLink } = require('./connection.js');
const { AGENT, keptHere } = require('./create.js');
const { listAgents, SETTLE_MS } = require('./renew.js');
const { problem, refusalFrom } = require('./errors.js');
const TIMEOUT_MS = 60_000;
const ANSWER_MS = 20_000;
const text = (v) => (typeof v === 'string' ? v : null);
function askingComputer(home) {
    const computer = readComputer(home);
    if (!computer.setUp)
        throw problem('not_set_up');
    if (!computer.complete)
        throw problem('incomplete');
    return computer;
}
function keepNames(home, named) {
    const other = keptHere(AGENT, home).filter(({ id, kept }) => kept.status === 'active' && named.has(id) && (kept.name !== named.get(id).name || (kept.slug ?? null) !== named.get(id).slug || (kept.removed === true) !== named.get(id).removed));
    if (!other.length)
        return;
    try {
        withFolderLock(() => {
            for (const { id, dir } of other) {
                const file = path.join(dir, 'agent.json');
                try {
                    const { name, slug, removed } = named.get(id);
                    const { removed: _was, ...kept } = JSON.parse(fs.readFileSync(file, 'utf8'));
                    writeSafely(file, `${JSON.stringify({ ...kept, name, slug, ...(removed ? { removed: true } : {}) }, null, 2)}\n`);
                }
                catch { }
            }
        }, { dir: asyxFolder(home) });
    }
    catch { }
}
const answered = (e) => e.asyxCode !== undefined || ['refused', 'bad_answer'].includes(e.code);
async function namesNow({ home, transport, deadline }) {
    const computer = askingComputer(home);
    const link = await openLink(computer, { transport, deadline, waitForAgentsMs: 0 });
    const named = new Map();
    try {
        for (let after;;) {
            const left = deadline - Date.now();
            const data = left > 0 ? await link.ask('list', { requestId: `list-${randomUUID()}`, ...(after ? { after } : {}) }, Math.min(ANSWER_MS, link.questionMs, left)) : null;
            if (!data)
                throw problem('no_answer_asked');
            if (data.ok !== true)
                throw refusalFrom(data);
            if (!Array.isArray(data.agents))
                throw problem('bad_answer');
            for (const a of data.agents)
                if (text(a?.agentId))
                    named.set(a.agentId, { name: text(a.name), slug: text(a.slug), removed: a.removed === true });
            if (!text(data.next) || data.next === after)
                break;
            after = data.next;
        }
    }
    finally {
        await link.close();
    }
    keepNames(home, named);
    return named;
}
async function currentAgents({ home = os.homedir(), timeoutMs = SETTLE_MS, transport } = {}) {
    const deadline = Date.now() + timeoutMs;
    const agents = await listAgents({ home, timeoutMs, transport });
    if (!agents.length)
        return { agents, stale: false };
    let named;
    try {
        named = await namesNow({ home, transport, deadline });
    }
    catch {
        return { agents: agents.map((a) => ({ ...a, stale: true })), stale: true };
    }
    return { agents: agents.map((a) => { const now = named.get(a.id); return now ? { ...a, name: now.name, slug: now.slug, ...(now.removed ? { removed: true } : {}) } : a; }), stale: false };
}
async function findAgent(word, { home = os.homedir(), timeoutMs = SETTLE_MS, transport } = {}) {
    const asked = String(word ?? '');
    if (asked.startsWith('agent_'))
        return { id: asked, stale: false };
    let named;
    let stale = false;
    try {
        named = await namesNow({ home, transport, deadline: Date.now() + timeoutMs });
    }
    catch (e) {
        if (e.code === 'not_set_up' || answered(e))
            throw e;
        stale = true;
        const { id: computerId } = readComputer(home);
        named = new Map(keptHere(AGENT, home).filter(({ kept }) => kept.status === 'active' && kept.computerId === computerId).map(({ id, kept }) => [id, { name: text(kept.name), slug: text(kept.slug), removed: kept.removed === true }]));
    }
    const found = [...named].filter(([, a]) => a.name === asked || (a.slug === asked && !a.removed));
    if (found.length !== 1)
        throw problem(stale ? 'agent_not_known_here' : 'agent_not_found');
    return { id: found[0][0], stale };
}
async function renameAgent(agentId, { slug, home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = 0, onWait, transport } = {}) {
    if (slug !== null && typeof slug !== 'string')
        throw new TypeError('renameAgent needs a slug, or null to clear it');
    const deadline = Date.now() + timeoutMs;
    const link = await openLink(askingComputer(home), { transport, deadline, waitForAgentsMs, onWait });
    let data;
    try {
        data = await link.ask('rename', { requestId: `rename-${randomUUID()}`, agentId, ...(slug === null ? { clear: true } : { slug }) }, Math.min(ANSWER_MS, deadline - Date.now()));
    }
    finally {
        await link.close();
    }
    if (!data)
        throw problem('no_answer_asked');
    if (data.ok !== true)
        throw refusalFrom(data);
    if (data.agentId !== agentId || !text(data.name) || (data.slug ?? null) !== slug)
        throw problem('bad_answer');
    keepNames(home, new Map([[agentId, { name: data.name, slug, removed: false }]]));
    return { id: agentId, name: data.name, slug };
}
module.exports = { currentAgents, findAgent, renameAgent };
