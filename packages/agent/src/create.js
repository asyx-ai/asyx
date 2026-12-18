'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { X509Certificate, createPrivateKey, randomBytes, randomUUID } = require('node:crypto');
const { asyxFolder, withFolderLock, writeSafely } = require('./folder.js');
const { readComputer } = require('./computer.js');
const { makeKeyAndRequest } = require('./keys.js');
const { openLink, askAgentsStatus, sleep } = require('./connection.js');
const { AsyxAgentError, problem, refusalFrom } = require('./errors.js');
const TIMEOUT_MS = 90_000;
const WAIT_FOR_AGENTS_MS = 20_000;
const ANSWER_MS = 20_000;
const AGAIN_MS = 2_000;
const AGENT_ID = /^agent_[0-9A-F]{12}$/;
const SEND_AGAIN = ['create_in_progress', 'internal_error'];
const SAYS_NOTHING = ['agents_off', 'no_onty_plan', 'not_an_active_computer', 'identity_refused', 'unknown_command', ...SEND_AGAIN];
const agentsDir = (home) => path.join(asyxFolder(home), 'agents');
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
const lockOf = (home) => ({ dir: asyxFolder(home) });
const lives = (pid) => { try {
    process.kill(pid, 0);
    return true;
}
catch (e) {
    return e.code === 'EPERM';
} };
const taken = ({ asking }) => Boolean(asking) && asking.until > Date.now() && (asking.host !== os.hostname() || lives(asking.pid));
const askedBy = (until) => ({ until, pid: process.pid, host: os.hostname(), by: randomBytes(8).toString('hex') });
const sameName = (a, b) => (a ?? null) === (b ?? null);
function takeUnanswered(home, computerId, name, until) {
    return withFolderLock(() => {
        let ids = [];
        try {
            ids = fs.readdirSync(agentsDir(home)).filter((d) => AGENT_ID.test(d)).sort();
        }
        catch {
            return null;
        }
        for (const agentId of ids) {
            const dir = path.join(agentsDir(home), agentId);
            try {
                const kept = JSON.parse(fs.readFileSync(path.join(dir, 'agent.json'), 'utf8'));
                if (kept.status !== 'pending' || kept.computerId !== computerId || !sameName(kept.name, name) || taken(kept))
                    continue;
                const csrPem = fs.readFileSync(path.join(dir, 'agent.csr.pem'), 'utf8');
                createPrivateKey(fs.readFileSync(path.join(dir, 'private.pem.key')));
                const mine = { ...kept, asking: askedBy(until) };
                writeSafely(path.join(dir, 'agent.json'), json(mine));
                return { agentId, dir, csrPem, requestId: kept.requestId, kept: mine, again: true };
            }
            catch { }
        }
        return null;
    }, lockOf(home));
}
async function newRequest(home, computerId, name, until) {
    const agentId = `agent_${randomBytes(6).toString('hex').toUpperCase()}`;
    const { keyPem, csrPem } = await makeKeyAndRequest(agentId);
    const dir = path.join(agentsDir(home), agentId);
    const kept = { agentId, status: 'pending', name: name ?? null, computerId, requestId: `agent-${randomUUID()}`, asking: askedBy(until) };
    withFolderLock(() => {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeSafely(path.join(dir, 'private.pem.key'), keyPem);
        writeSafely(path.join(dir, 'agent.csr.pem'), csrPem);
        writeSafely(path.join(dir, 'agent.json'), json(kept));
    }, lockOf(home));
    return { agentId, dir, csrPem, requestId: kept.requestId, kept, again: false };
}
const stateOf = (request) => { try {
    return JSON.parse(fs.readFileSync(path.join(request.dir, 'agent.json'), 'utf8'));
}
catch {
    return null;
} };
const ifMine = (home, request, change) => withFolderLock(() => { if (stateOf(request)?.asking?.by === request.kept.asking.by)
    change(); }, lockOf(home));
const remove = (home, request) => ifMine(home, request, () => fs.rmSync(request.dir, { recursive: true, force: true }));
const keepForLater = (home, request) => ifMine(home, request, () => writeSafely(path.join(request.dir, 'agent.json'), json({ ...request.kept, asking: null })));
function store(home, computer, request, data) {
    return withFolderLock(() => {
        const made = (name) => ({ id: request.agentId, name, computerId: computer.id, dir: request.dir });
        const now = stateOf(request);
        if (now?.status === 'active')
            return made(now.name);
        let fits = false;
        try {
            const key = createPrivateKey(fs.readFileSync(path.join(request.dir, 'private.pem.key')));
            fits = data.agentId === request.agentId && new X509Certificate(data.certificatePem).checkPrivateKey(key);
        }
        catch { }
        if (!fits)
            throw problem('bad_answer');
        const name = typeof data.name === 'string' ? data.name : request.kept.name;
        writeSafely(path.join(request.dir, 'device.pem.crt'), data.certificatePem);
        writeSafely(path.join(request.dir, 'AmazonRootCA1.pem'), fs.readFileSync(computer.caPath));
        writeSafely(path.join(request.dir, 'manifest.json'), json({ endpoint: data.endpoint || computer.endpoint, region: computer.region }));
        writeSafely(path.join(request.dir, 'agent.json'), json({ agentId: request.agentId, status: 'active', name, computerId: computer.id, createdAt: new Date().toISOString() }));
        fs.rmSync(path.join(request.dir, 'agent.csr.pem'), { force: true });
        return made(name);
    }, lockOf(home));
}
async function createAgent({ name, home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_FOR_AGENTS_MS, onWait, transport } = {}) {
    const deadline = Date.now() + timeoutMs;
    const computer = readComputer(home);
    if (!computer.setUp)
        throw problem('not_set_up');
    if (!computer.complete)
        throw problem('incomplete');
    let asked;
    const whenAgentsOff = async () => {
        if (asked !== undefined)
            return asked;
        asked = null;
        const { data } = await askAgentsStatus(computer, { transport, deadline });
        if (data?.ok !== true)
            return null;
        if (data.ontyPlan === 'no')
            throw new AsyxAgentError('no_plan', typeof data.message === 'string' && data.message ? data.message : 'Agents are not enabled for your account.', { reason: 'no_onty_plan' });
        asked = data.ontyPlan === 'yes' ? { ontyPlan: 'yes' } : null;
        return asked;
    };
    const open = (waitMs) => openLink(computer, { transport, deadline, waitForAgentsMs: waitMs, onWait, whenAgentsOff });
    let link = await open(waitForAgentsMs);
    let request = null;
    try {
        request = takeUnanswered(home, computer.id, name, deadline);
        request ||= await newRequest(home, computer.id, name, deadline);
        for (let mayExist = request.again;;) {
            const left = deadline - Date.now();
            const data = left > 0 ? await link.ask('create', { requestId: request.requestId, csrPem: request.csrPem, ...(name === undefined ? {} : { name }) }, Math.min(ANSWER_MS, left)) : null;
            if (data?.ok === true)
                return store(home, computer, request, data);
            if (data?.error === 'agent_removed' && request.again) {
                remove(home, request);
                request = null;
                request = await newRequest(home, computer.id, name, deadline);
                mayExist = false;
                continue;
            }
            if (data && !SEND_AGAIN.includes(data.error)) {
                if (!(mayExist && SAYS_NOTHING.includes(data.error))) {
                    remove(home, request);
                    request = null;
                }
                throw refusalFrom(data);
            }
            mayExist = true;
            if (Date.now() + AGAIN_MS >= deadline)
                throw data ? refusalFrom(data) : problem('no_answer');
            await sleep(AGAIN_MS);
            if (!data) {
                await link.close();
                link = await open(0);
            }
        }
    }
    catch (e) {
        if (request) {
            try {
                keepForLater(home, request);
            }
            catch { }
        }
        throw e;
    }
    finally {
        await link.close();
    }
}
module.exports = { createAgent };
