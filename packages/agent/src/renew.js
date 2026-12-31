'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { X509Certificate, randomUUID } = require('node:crypto');
const { withFolderLock, writeSafely, asyxFolder } = require('./folder.js');
const { rmSync } = require('./remove.js');
const { readComputer } = require('./computer.js');
const { makeKeyAndRequest, requestFor, fits, pairIn, putPair, putCertThenKey, putCert, removeAside, keyIn, writeKey, sameKey, filledKey, identityWith, keyStorageOfKey, chipKeyWorks, setChipKeyAside } = require('./keys.js');
const { openLink, askOnce, sleep } = require('./connection.js');
const { inTurn } = require('./turns.js');
const { checkForm, formIn, formAfter, placeOf, writeForm, FORM_OF } = require('./app-key.js');
const { AGENT, connectsAs, keptHere, usable, hasKey, taken, askedBy } = require('./create.js');
const { problem, refusalFrom } = require('./errors.js');
const { forAgent, removedCode } = require('./removed.js');
const TIMEOUT_MS = 90_000;
const WAIT_MS = 20_000;
const ANSWER_MS = 20_000;
const AGAIN_MS = 2_000;
const SETTLE_MS = 30_000;
const BOTH_MS = 600_000;
const OFF_MS = 360_000;
const PASSING = ['internal_error', 'create_in_progress'];
const CERT = 'device.pem.crt';
const STATE = 'renewal.json';
const stateIn = (dir) => { try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, STATE), 'utf8'));
    return s && typeof s === 'object' ? s : null;
}
catch {
    return null;
} };
const keep = (dir, state) => writeSafely(path.join(dir, STATE), `${JSON.stringify(state, null, 2)}\n`);
function putFixed(dir, which) {
    const pair = pairIn(dir, which);
    const forms = stateIn(dir)?.forms;
    putPair(dir, pair, '', () => { if (forms)
        writeForm(dir, forms[which] ?? null);
    else if (formIn(dir) !== null)
        writeForm(dir, FORM_OF[keyStorageOfKey(pair.key)]); });
}
function putBack(dir) {
    const state = stateIn(dir);
    return { ...state, ...(state?.forms && keyStorageOfKey(keyIn(dir, 'new-')) !== keyStorageOfKey(keyIn(dir, 'old-')) ? { back: true } : {}) };
}
function clean(dir) {
    if (fs.existsSync(path.join(dir, STATE)))
        keep(dir, { step: 'aside', asking: null });
    removeAside(dir);
    rmSync(path.join(dir, STATE), { force: true });
}
const datesIn = (cert) => { const c = new X509Certificate(cert); return { notBefore: new Date(c.validFrom).toISOString(), notAfter: new Date(c.validTo).toISOString() }; };
function certificateDates(id, { home = os.homedir() } = {}) {
    const folder = /^agent_[0-9A-F]{12}$/.test(id) ? 'agents' : /^app_[0-9A-F]{12}$/.test(id) ? 'apps' : null;
    try {
        return datesIn(fs.readFileSync(path.join(asyxFolder(home), folder, id, CERT)));
    }
    catch {
        return { notBefore: null, notAfter: null };
    }
}
function holdOn(dir, home, asking) {
    return (change) => withFolderLock(() => { if (stateIn(dir)?.asking?.by !== asking.by)
        return false; change(); return true; }, { dir: asyxFolder(home) });
}
const askAs = (own, which, op, message, o) => askOnce(identityWith(own, which), op, { requestId: `renew-${randomUUID()}`, ...message }, o);
async function isCurrent(own, which, { transport, deadline, waitMs, stopped }) {
    let sent = false;
    for (;;) {
        let error;
        try {
            const data = await askAs(own, which, 'renew_confirm', {}, { transport, deadline: Math.min(deadline, Date.now() + waitMs + ANSWER_MS), waitMs, stopped });
            if (data?.ok === true && data.current === true)
                return { current: true };
            if (data && data.ok !== true && !PASSING.includes(data.error))
                return { error: refusalFrom(data), refused: true, sent };
            sent = true;
            error = !data ? problem('no_answer_asked') : data.ok === true ? problem('bad_answer') : refusalFrom(data);
        }
        catch (e) {
            if (e.code === stopped)
                return { error: e, refused: true, sent };
            error = e;
            if (!sent)
                return { error, sent };
        }
        if (Date.now() + AGAIN_MS >= deadline)
            return { error, sent };
        await sleep(AGAIN_MS);
    }
}
async function decide(own, change, { sent, ...o }) {
    const { dir } = own;
    const end = (which) => change(() => { putFixed(dir, which); clean(dir); });
    const later = (which) => change(() => { if (which)
        putFixed(dir, which); keep(dir, { ...(which === 'old-' ? putBack(dir) : stateIn(dir)), asking: null }); });
    if (stateIn(dir)?.back) {
        const kept = await isCurrent(own, 'old-', { ...o, waitMs: 0 });
        if (kept.current) {
            if (stateIn(dir)?.until > Date.now())
                later('old-');
            else
                end('old-');
            return;
        }
        if (!kept.refused)
            throw kept.error;
    }
    const fresh = await isCurrent(own, 'new-', { ...o, deadline: o.deadline - Math.min(ANSWER_MS, (o.deadline - Date.now()) / 3) });
    if (fresh.current) {
        const ofAnApp = Boolean(stateIn(dir)?.forms);
        try {
            end('new-');
        }
        catch (e) {
            if (!ofAnApp || !fits(pairIn(dir)) || (keyIn(dir, 'new-') && !sameKey(keyIn(dir), keyIn(dir, 'new-'))))
                throw e;
            try {
                change(() => keep(dir, { ...stateIn(dir), asking: null }));
            }
            catch { }
        }
        return;
    }
    const before = await isCurrent(own, 'old-', { ...o, waitMs: 0 });
    if (before.current && fresh.refused && !(stateIn(dir)?.until > Date.now()))
        end('old-');
    else if (before.current)
        later('old-');
    else if (before.refused && !fresh.refused)
        later('new-');
    else
        later(sent || fresh.sent ? null : 'old-');
    throw fresh.error;
}
const ownFiles = (id, dir) => ({ id, dir, endpoint: JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).endpoint, caPath: path.join(dir, 'AmazonRootCA1.pem') });
async function settleOne(kind, { id, dir, kept }, { home, transport, deadline }) {
    if (kept.status !== 'active' || !fs.existsSync(path.join(dir, STATE)))
        return;
    if (kind.keyChoice) {
        try {
            checkForm(id, dir);
        }
        catch {
            return;
        }
    }
    const asking = askedBy(Math.min(deadline, Date.now() + SETTLE_MS) + ANSWER_MS);
    const change = holdOn(dir, home, asking);
    let claimed = false;
    try {
        const own = ownFiles(id, dir);
        claimed = withFolderLock(() => {
            if (!fs.existsSync(path.join(dir, STATE)))
                return false;
            const now = pairIn(dir);
            const fresh = pairIn(dir, 'new-');
            const old = pairIn(dir, 'old-');
            const state = stateIn(dir) ?? { step: fits(fresh) && fits(old) ? 'moved' : fits(now) ? 'aside' : null };
            if (taken(state))
                return false;
            if (state.step === 'aside' || (state.step === 'new_key' && sameKey(now.key, fresh.key) && fits(now))) {
                clean(dir);
                return false;
            }
            if (state.step !== 'moved')
                return false;
            if (!fits(fresh) || !fits(old))
                return false;
            if (!fits(now))
                putFixed(dir, 'old-');
            keep(dir, { ...state, step: 'moved', until: Number(state.until) || (stateIn(dir) ? 0 : Date.now() + BOTH_MS + OFF_MS), asking });
            return true;
        }, { dir: asyxFolder(home) });
        if (claimed)
            await decide(own, change, { sent: true, transport, deadline: Math.min(deadline, Date.now() + SETTLE_MS), waitMs: 0, stopped: kind.stopped });
    }
    catch {
        try {
            if (claimed)
                change(() => keep(dir, { ...stateIn(dir), asking: null }));
        }
        catch { }
    }
}
async function settle(kind, o, id) {
    for (const found of keptHere(kind, o.home)) {
        if (id === undefined) {
            if (fs.existsSync(path.join(found.dir, STATE)))
                await inTurn(o.home, found.id, { deadline: o.deadline, noAnswer: 'no_answer_asked' }, () => settleOne(kind, found, o)).catch(() => { });
        }
        else if (found.id === id)
            await settleOne(kind, found, o);
    }
}
function certificateIn(kind, id, key, data) {
    const cert = typeof data.certificatePem === 'string' ? data.certificatePem : null;
    if (data[kind.idField] !== id || !cert || !fits({ key, cert }))
        throw problem('bad_answer');
    return cert;
}
const removedOr = (kind, id, home, run) => (kind === AGENT ? forAgent(id, home, run) : run());
const renew = async (kind, id, { home = os.homedir(), ...options } = {}) => removedOr(kind, id, home, () => renewHere(kind, id, { home, ...options }));
async function renewHere(kind, id, { home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport, place } = {}) {
    const deadline = Date.now() + timeoutMs;
    return inTurn(home, id, { deadline, noAnswer: 'no_answer_asked' }, async () => {
        const goesTo = () => { const { certPath } = connectsAs(kind, id, home); return kind.keyChoice ? place ?? placeOf(path.dirname(certPath)) : undefined; };
        let made = null;
        const make = async (to) => { if (!made || made.to !== to)
            made = { to, ...(await makeKeyAndRequest(id, path.dirname(connectsAs(kind, id, home).certPath), to)) }; };
        if (kind.keyChoice && goesTo() === 'enclave')
            await make('enclave');
        await settle(kind, { home, transport, deadline }, id);
        const { endpoint, caPath, certPath } = connectsAs(kind, id, home);
        const dir = path.dirname(certPath);
        const own = { id, dir, endpoint, caPath };
        if (stateIn(dir)?.step === 'new_key') {
            const here = await isCurrent(own, '', { transport, deadline, waitMs: 0, stopped: kind.stopped });
            if (!here.current)
                throw here.error;
        }
        await make(goesTo());
        const asking = askedBy(deadline + ANSWER_MS);
        const change = holdOn(dir, home, asking);
        const again = withFolderLock(() => {
            const left = stateIn(dir);
            if (left && taken(left))
                throw problem('renewal_running');
            if (left?.step === 'moved') {
                keep(dir, { ...left, asking });
                const waiting = pairIn(dir, 'new-').key;
                return kind.keyChoice && keyStorageOfKey(waiting) !== made.to ? null : waiting;
            }
            clean(dir);
            keep(dir, { step: 'aside', asking });
            writeKey(dir, made.key, 'new-');
            return null;
        }, { dir: asyxFolder(home) });
        const key = again ?? made.key;
        let cert;
        let moving = false;
        try {
            const csrPem = filledKey(again) ? await requestFor(id, again, dir) : made.csrPem;
            const data = await askAs(own, '', 'renew', { csrPem, key_storage: keyStorageOfKey(key) }, { transport, deadline: Math.min(deadline, Date.now() + waitForAgentsMs + ANSWER_MS), waitMs: waitForAgentsMs, onWait, stopped: kind.stopped });
            if (!data)
                throw problem('no_answer_asked');
            if (data.ok !== true)
                throw refusalFrom(data);
            cert = certificateIn(kind, id, key, data);
            const moved = change(() => {
                putPair(dir, pairIn(dir), 'old-');
                if (!fits(pairIn(dir, 'old-')))
                    throw problem('bad_answer');
                if (!sameKey(keyIn(dir, 'new-'), key))
                    writeKey(dir, key, 'new-');
                putCert(dir, cert, 'new-');
                const forms = kind.keyChoice ? { forms: { 'old-': formIn(dir), 'new-': formAfter(dir, made.to, place) } } : {};
                keep(dir, { step: 'moved', until: Math.max(Date.parse(data.pendingUntil) || 0, Date.now() + BOTH_MS) + OFF_MS, ...forms, asking });
                moving = true;
                putFixed(dir, 'new-');
            });
            if (!moved)
                throw problem('renewal_running');
        }
        catch (e) {
            try {
                change(() => {
                    const now = stateIn(dir);
                    if (now.step !== 'moved') {
                        clean(dir);
                        return;
                    }
                    if (moving)
                        keep(dir, putBack(dir));
                    if (moving || !fits(pairIn(dir)))
                        putFixed(dir, 'old-');
                    keep(dir, { ...stateIn(dir), asking: null });
                });
            }
            catch { }
            throw e;
        }
        await decide(own, change, { sent: false, transport, deadline, waitMs: waitForAgentsMs, stopped: kind.stopped });
        return { id, dir, ...datesIn(cert) };
    });
}
const rekey = async (kind, id, { home = os.homedir(), ...options } = {}) => removedOr(kind, id, home, () => rekeyHere(kind, id, { home, ...options }));
async function rekeyHere(kind, id, { home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_MS, onWait, transport, place, lostInChip = false } = {}) {
    const deadline = Date.now() + timeoutMs;
    return inTurn(home, id, { deadline, noAnswer: 'no_answer_asked' }, async () => {
        const computer = readComputer(home);
        if (!computer.setUp)
            throw problem('not_set_up');
        if (!computer.complete)
            throw problem('incomplete');
        await settle(kind, { home, transport, deadline }, id);
        const found = keptHere(kind, home).find((o) => o.id === id && o.kept.status === 'active');
        if (!found)
            throw problem(kind.lacks.identity);
        const { dir } = found;
        if (kind.keyChoice)
            checkForm(id, dir);
        if (hasKey(dir) && !lostInChip && stateIn(dir)?.step !== 'new_key')
            throw problem(kind.lacks.nothing);
        if (!['manifest.json', 'AmazonRootCA1.pem'].every((name) => usable(dir, name)))
            throw problem(kind.lacks.files);
        const to = kind.keyChoice ? place ?? placeOf(dir) : undefined;
        const first = to === 'enclave' ? await makeKeyAndRequest(id, dir, to) : null;
        const open = (waitMs) => openLink(computer, { transport, deadline, waitForAgentsMs: waitMs, onWait });
        let link = await open(waitForAgentsMs);
        try {
            const made = first ?? await makeKeyAndRequest(id, dir, to);
            const asking = askedBy(deadline + ANSWER_MS);
            const change = holdOn(dir, home, asking);
            const { key, again } = withFolderLock(() => {
                const left = stateIn(dir);
                const before = left?.step === 'new_key' ? keyIn(dir, 'new-') : null;
                if (left && taken(left))
                    throw problem('renewal_running');
                if (filledKey(before) && (!kind.keyChoice || keyStorageOfKey(before) === to)) {
                    keep(dir, { ...left, asking });
                    return { key: before, again: true };
                }
                clean(dir);
                keep(dir, { step: 'new_key', asking });
                writeKey(dir, made.key, 'new-');
                return { key: made.key, again: false };
            }, { dir: asyxFolder(home) });
            let mayBeMade = again;
            try {
                const csrPem = again ? await requestFor(id, key, dir) : made.csrPem;
                for (;;) {
                    const left = deadline - Date.now();
                    const data = left > 0 ? await link.ask('new_key', { requestId: `renew-${randomUUID()}`, id, csrPem, key_storage: keyStorageOfKey(key) }, Math.min(ANSWER_MS, left)) : null;
                    if (data?.ok === true) {
                        mayBeMade = true;
                        const cert = certificateIn(kind, id, key, data);
                        if (!change(() => {
                            if (lostInChip)
                                setChipKeyAside(dir);
                            putCertThenKey(dir, { key, cert }, () => { if (kind.keyChoice)
                                writeForm(dir, formAfter(dir, to, place)); });
                            clean(dir);
                        }))
                            throw problem('renewal_running');
                        return { id, dir, ...datesIn(cert) };
                    }
                    if (data && !PASSING.includes(data.error))
                        throw refusalFrom(data);
                    if (!data || data.error === 'internal_error')
                        mayBeMade = true;
                    if (Date.now() + AGAIN_MS >= deadline)
                        throw data ? refusalFrom(data) : problem('no_answer_asked');
                    await sleep(AGAIN_MS);
                    if (!data) {
                        await link.close();
                        link = await open(0);
                    }
                }
            }
            catch (e) {
                try {
                    change(() => { if (mayBeMade)
                        keep(dir, { step: 'new_key', asking: null });
                    else
                        clean(dir); });
                }
                catch { }
                throw e;
            }
        }
        finally {
            await link.close();
        }
    });
}
async function listAgents({ home = os.homedir(), timeoutMs = SETTLE_MS, transport } = {}) {
    await settle(AGENT, { home, transport, deadline: Date.now() + timeoutMs });
    const { id: computerId } = readComputer(home);
    return keptHere(AGENT, home).filter(({ id, kept }) => (!computerId || kept.computerId === computerId) && !removedCode(id, home)).map(({ id, dir, kept }) => ({
        id, name: kept.name ?? null, slug: kept.slug ?? null, state: kept.status === 'active' ? 'made' : 'not_finished', computerId: kept.computerId, dir, ...(kept.appId ? { appId: kept.appId } : {}), ...certificateDates(id, { home }),
    }));
}
const renewAgent = async (agentId, options) => renew(AGENT, agentId, options);
const rekeyAgent = async (agentId, options) => rekey(AGENT, agentId, options);
async function newKeysFor(kind, { home = os.homedir(), ...options } = {}, give) {
    const computer = readComputer(home);
    if (!computer.setUp)
        throw problem('not_set_up');
    const done = [];
    for (const { id, dir, kept } of keptHere(kind, home)) {
        if (kept.status !== 'active' || kept.computerId !== computer.id)
            continue;
        try {
            const got = await give(id, dir, { home, ...options });
            if (got)
                done.push(got);
        }
        catch (e) {
            done.push({ id, dir, error: { code: e.code, message: e.message } });
        }
    }
    return done;
}
const newKeysForAgents = async (options) => newKeysFor(AGENT, options, async (id, dir, o) => {
    const works = await chipKeyWorks(id, dir);
    if (works === true || (works === null && hasKey(dir)))
        return null;
    if (works === false)
        setChipKeyAside(dir);
    return rekey(AGENT, id, o);
});
module.exports = { renew, rekey, settle, certificateDates, listAgents, renewAgent, rekeyAgent, newKeysFor, newKeysForAgents, SETTLE_MS };
