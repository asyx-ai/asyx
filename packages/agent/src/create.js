'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { X509Certificate, randomBytes, randomUUID } = require('node:crypto');
const { asyxFolder, withFolderLock, writeSafely } = require('./folder.js');
const { rmSync } = require('./remove.js');
const { readComputer } = require('./computer.js');
const { makeKeyAndRequest, requestFor, hasKey, usableKeyIn, writeKey, fitsKeyIn, identityFiles, keyStorageOfKey } = require('./keys.js');
const { openLink, askAgentsStatus, askOntyApproval, sleep } = require('./connection.js');
const { AsyxAgentError, problem, refusalFrom } = require('./errors.js');
const { checkForm } = require('./app-key.js');
const TIMEOUT_MS = 90_000;
const WAIT_FOR_AGENTS_MS = 20_000;
const ANSWER_MS = 20_000;
const AGAIN_MS = 2_000;
const OTHER_COPY_MS = 250;
const SEND_AGAIN = ['create_in_progress', 'internal_error'];
const SAYS_NOTHING = ['agents_off', 'no_onty_plan', 'no_plan', 'not_an_active_computer', 'identity_refused', 'unknown_command', ...SEND_AGAIN];
const BUSY = 'busy';
const slugIn = (data) => (typeof data.slug === 'string' ? data.slug : null);
const placeIn = ({ place: p }) => (Number.isInteger(p?.number) && (Number.isInteger(p.of) || p.of === 'unlimited') && typeof p.plan === 'string' ? { place: { number: p.number, of: p.of, plan: p.plan } } : {});
const same = (a, b) => (a ?? null) === (b ?? null);
const AGENT = Object.freeze({
    folder: 'agents', word: 'agent', idField: 'agentId', op: 'create', gone: 'agent_removed', saysNothing: SAYS_NOTHING, noAnswer: 'no_answer',
    keep: ({ slug, app }) => ({ slug: slug ?? null, ...(app === undefined ? {} : { app }) }),
    send: ({ slug, app }) => ({ ...((slug ?? null) === null ? {} : { slug }), ...(app === undefined ? {} : { app }) }),
    fits: (kept, asked) => (asked.requestId !== undefined ? kept.requestId === asked.requestId : kept.status === 'pending' && same(kept.slug, asked.slug) && same(kept.app, asked.app)),
    requestOf: (asked) => asked.requestId,
    stored: (data, kept) => ({ slug: slugIn(data), ...(typeof data.appId === 'string' ? { appId: data.appId } : {}), ...(kept.requestId ? { requestId: kept.requestId } : {}) }),
    given: (data, stored) => ({ ...(typeof data.name === 'string' ? { name: data.name } : {}), slug: slugIn(data), ...(stored.appId ? { appId: stored.appId } : placeIn(data)) }),
    lacks: { identity: 'agent_not_here', key: 'agent_key_missing', files: 'agent_files_missing', nothing: 'agent_key_here' }, stopped: 'agent_stopped',
});
const kindDir = (kind, home) => path.join(asyxFolder(home), kind.folder);
const fileOf = (kind, dir) => path.join(dir, `${kind.word}.json`);
const csrOf = (kind, dir) => path.join(dir, `${kind.word}.csr.pem`);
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
function keptHere(kind, home) {
    const idRe = new RegExp(`^${kind.word}_[0-9A-F]{12}$`);
    let ids = [];
    try {
        ids = fs.readdirSync(kindDir(kind, home)).filter((d) => idRe.test(d)).sort();
    }
    catch {
        return [];
    }
    return ids.flatMap((id) => {
        const dir = path.join(kindDir(kind, home), id);
        try {
            const kept = JSON.parse(fs.readFileSync(fileOf(kind, dir), 'utf8'));
            return kept && typeof kept === 'object' && (!kind.owns || kind.owns(kept)) ? [{ id, dir, kept }] : [];
        }
        catch {
            return [];
        }
    });
}
function usable(dir, name) {
    try {
        const text = fs.readFileSync(path.join(dir, name), 'utf8');
        if (name === 'manifest.json')
            return Boolean(JSON.parse(text).endpoint);
        if (name === 'device.pem.crt')
            new X509Certificate(text);
        return text.length > 0;
    }
    catch {
        return false;
    }
}
function connectsAs(kind, id, home) {
    const found = keptHere(kind, home).find((o) => o.id === id && o.kept.status === 'active');
    if (!found)
        throw problem(kind.lacks.identity);
    if (kind.keyChoice)
        checkForm(id, found.dir);
    if (!hasKey(found.dir))
        throw problem(kind.lacks.key, { [kind.idField]: id });
    if (!['manifest.json', 'device.pem.crt', 'AmazonRootCA1.pem'].every((name) => usable(found.dir, name)))
        throw problem(kind.lacks.files);
    const { endpoint } = JSON.parse(fs.readFileSync(path.join(found.dir, 'manifest.json'), 'utf8'));
    return { id, endpoint, ...identityFiles(found.dir) };
}
function takeKept(kind, home, computerId, asked, until, not) {
    return withFolderLock(() => {
        const fitting = keptHere(kind, home).filter(({ id, kept }) => !not.includes(id) && kept.computerId === computerId && kind.fits(kept, asked));
        asked.inPlace?.(fitting);
        for (const { id, dir, kept } of fitting.sort((a, b) => (a.kept.status === 'active') - (b.kept.status === 'active'))) {
            try {
                if (kept.status === 'pending' && taken(kept)) {
                    if (kind.once)
                        return BUSY;
                    continue;
                }
                const key = usableKeyIn(dir);
                if (kept.status === 'active' && (kind.once || kind.requestOf?.(asked) !== undefined))
                    return { id, dir, key, requestId: kind.requestOf?.(asked) ?? `${kind.word}-${randomUUID()}`, kept, again: true, whole: true };
                let csrPem;
                try {
                    csrPem = fs.readFileSync(csrOf(kind, dir), 'utf8');
                }
                catch { }
                const mine = { ...kept, asking: askedBy(until) };
                writeSafely(fileOf(kind, dir), json(mine));
                return { id, dir, key, csrPem, requestId: kept.requestId, kept: mine, again: true };
            }
            catch { }
        }
        return null;
    }, lockOf(home));
}
async function newKey(kind, home, place) {
    const id = `${kind.word}_${randomBytes(6).toString('hex').toUpperCase()}`;
    const dir = path.join(kindDir(kind, home), id);
    return { id, dir, ...(await makeKeyAndRequest(id, dir, place)) };
}
async function newRequest(kind, home, computerId, asked, until, seen) {
    const { id, dir, key, csrPem } = asked.made?.shift() ?? await newKey(kind, home, asked.place);
    const kept = { [kind.idField]: id, status: 'pending', ...kind.keep(asked), computerId, requestId: kind.requestOf?.(asked) ?? `${kind.word}-${randomUUID()}`, asking: askedBy(until) };
    return withFolderLock(() => {
        if (kind.once && keptHere(kind, home).some((o) => !seen.includes(o.id) && o.kept.computerId === computerId && kind.fits(o.kept, asked)))
            return null;
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeKey(dir, key);
        writeSafely(csrOf(kind, dir), csrPem);
        writeSafely(fileOf(kind, dir), json(kept));
        return { id, dir, key, csrPem, requestId: kept.requestId, kept, again: false };
    }, lockOf(home));
}
async function requestToSend(kind, home, computerId, asked, until, not) {
    for (;;) {
        const seen = keptHere(kind, home).map((o) => o.id);
        const kept = takeKept(kind, home, computerId, asked, until, not);
        const request = kept === BUSY ? null : kept || await newRequest(kind, home, computerId, asked, until, seen);
        if (request)
            return request.csrPem ? request : { ...request, csrPem: await requestFor(request.id, request.key, request.dir) };
        if (Date.now() + OTHER_COPY_MS >= until)
            throw problem(kind.noAnswer);
        await sleep(OTHER_COPY_MS);
    }
}
const stateOf = (kind, request) => { try {
    return JSON.parse(fs.readFileSync(fileOf(kind, request.dir), 'utf8'));
}
catch {
    return null;
} };
const ifMine = (kind, home, request, change) => { if (!request.whole)
    withFolderLock(() => { if (stateOf(kind, request)?.asking?.by === request.kept.asking.by)
        change(); }, lockOf(home)); };
const remove = (kind, home, request) => ifMine(kind, home, request, () => rmSync(request.dir, { recursive: true, force: true }));
const keepForLater = (kind, home, request) => ifMine(kind, home, request, () => writeSafely(fileOf(kind, request.dir), json({ ...request.kept, asking: null })));
function store(kind, home, computer, request, data) {
    return withFolderLock(() => {
        const made = (o) => ({ id: request.id, name: o.name, computerId: computer.id, dir: request.dir, ...kind.given(data, o), repeated: data.repeated === true || Boolean(request.whole) });
        const file = (name) => path.join(request.dir, name);
        const now = stateOf(kind, request);
        if (now?.status === 'active' && !request.whole)
            return made(now);
        const fits = data[kind.idField] === request.id && fitsKeyIn(request.dir, data.certificatePem);
        if (!fits)
            throw problem('bad_answer');
        const files = {
            'device.pem.crt': data.certificatePem,
            'AmazonRootCA1.pem': fs.readFileSync(computer.caPath),
            'manifest.json': json({ endpoint: data.endpoint || computer.endpoint, region: computer.region }),
        };
        for (const [name, content] of Object.entries(files))
            if (!request.whole || !usable(request.dir, name))
                writeSafely(file(name), content);
        if (request.whole)
            return made(now || request.kept);
        const stored = { [kind.idField]: request.id, status: 'active', name: typeof data.name === 'string' ? data.name : request.kept.name, ...kind.stored(data, request.kept), computerId: computer.id, createdAt: new Date().toISOString() };
        writeSafely(fileOf(kind, request.dir), json(stored));
        rmSync(csrOf(kind, request.dir), { force: true });
        if (kind.once)
            for (const o of keptHere(kind, home))
                if (o.id !== request.id && o.kept.computerId === computer.id && (kind.replaces ?? kind.fits)(o.kept, stored))
                    rmSync(o.dir, { recursive: true, force: true });
        return made(stored);
    }, lockOf(home));
}
async function createIdentity(kind, asked, { home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_FOR_AGENTS_MS, onWait, transport } = {}) {
    const deadline = Date.now() + timeoutMs;
    await require('./renew.js').settle(kind, { home, transport, deadline });
    const computer = readComputer(home);
    if (!computer.setUp)
        throw problem('not_set_up');
    if (!computer.complete)
        throw problem('incomplete');
    let known;
    const whenAgentsOff = async () => {
        if (known !== undefined)
            return known;
        known = null;
        if (kind.asksOntyPlan === false)
            return null;
        const { data } = await askAgentsStatus(computer, { transport, deadline });
        if (data?.ok !== true)
            return null;
        if (data.ontyPlan === 'no')
            throw new AsyxAgentError('no_plan', typeof data.message === 'string' && data.message ? data.message : 'Agents are not enabled for your account.', { reason: 'no_onty_plan' });
        known = data.ontyPlan === 'yes' ? { ontyPlan: 'yes' } : null;
        if (known && kind.asksApproval) {
            const asked = await askOntyApproval(computer, { transport, deadline });
            if (asked.data?.ok === false && asked.data.error !== 'agents_off')
                throw refusalFrom(asked.data);
        }
        return known;
    };
    const open = (waitMs) => openLink(computer, { transport, deadline, waitForAgentsMs: waitMs, onWait, whenAgentsOff });
    const givenUp = [];
    const next = () => requestToSend(kind, home, computer.id, asked, deadline, givenUp);
    const refused = (data) => kind.refusal?.(data) || refusalFrom(data);
    let link = await open(waitForAgentsMs);
    let request = null;
    try {
        request = await next();
        for (let mayExist = request.again;;) {
            const left = deadline - Date.now();
            const data = left > 0 ? await link.ask(kind.op, { requestId: request.requestId, csrPem: request.csrPem, key_storage: keyStorageOfKey(request.key), ...kind.send(asked) }, Math.min(ANSWER_MS, left)) : null;
            if (data?.ok === true)
                return store(kind, home, computer, request, data);
            const other = kind.exists && data?.error === kind.exists && keptHere(kind, home).some((o) => o.id === data.appId && !givenUp.includes(o.id) && o.id !== request.id && kind.fits(o.kept, asked) && hasKey(o.dir));
            if (other || (data?.error === kind.gone && request.again)) {
                givenUp.push(request.id);
                remove(kind, home, request);
                request = null;
                request = await next();
                mayExist = request.again;
                continue;
            }
            if (data && !SEND_AGAIN.includes(data.error)) {
                if (!(mayExist && kind.saysNothing.includes(data.error))) {
                    remove(kind, home, request);
                    request = null;
                }
                throw refused(data);
            }
            mayExist = true;
            if (Date.now() + AGAIN_MS >= deadline)
                throw data ? refused(data) : problem(kind.noAnswer);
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
                keepForLater(kind, home, request);
            }
            catch { }
        }
        throw e;
    }
    finally {
        await link.close();
    }
}
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const createAgent = async ({ slug, app, requestId, ...options } = {}) => {
    if (requestId !== undefined && !REQUEST_ID.test(String(requestId)))
        throw new TypeError('createAgent: requestId is 1 to 80 of letters, digits, . : - _');
    return createIdentity(AGENT, { slug, app, ...(requestId === undefined ? {} : { requestId }) }, options);
};
module.exports = { AGENT, createAgent, createIdentity, newKey, connectsAs, keptHere, usable, hasKey, taken, askedBy, SAYS_NOTHING };
