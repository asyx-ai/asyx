'use strict';
const fs = require('node:fs');
const { randomBytes, randomUUID, X509Certificate } = require('node:crypto');
const { addressOf } = require('./address.js');
const { ISSUER, LIFE_SEC } = require('./person-ticket.js');
const { standInTicketKey, standInCertificateFor } = require('./keys.js');
const REFUSALS = Object.freeze({
    bad_request: 'The request has no valid request id.',
    bad_ref: 'The request does not say which app it is for: its ref has 1 to 80 letters, digits, dots, colons, hyphens or underscores.',
    app_exists: 'This {app} already exists on this computer, made with another key. Nothing was changed. To make it again, remove it with asyx app remove or in the Asyx console.',
    app_id_taken: 'That app id is already used, so nothing was made. Run the same asyx app create again; it makes a new id.',
    bad_own: "The request's own is true for an app of your own, or left out for Onty's. Nothing was made.",
    app_name_needed: 'An app of your own needs a name. Give it one with --name.',
    app_has_no_agents: 'This is an app of your own, and no agent belongs to it. Create the agent without --app: it is then an independent agent.',
    no_agents_apps_plan: "This account has no Agents & Apps plan. The console's Plans page shows how to get one.",
    app_not_here: 'This app is not on this computer. An agent belongs to an app of its own computer; asyx app list shows them.',
    use_app_create: 'Onty is now an app that accepts agents: run asyx app create --ref <ref> --accepts-agents.',
    no_plan: 'Your account has no plan that includes Onty.',
    computers_only: 'Only a computer can create an agent.',
    bad_slug: 'A slug has 2 to 32 characters, small letters, digits and hyphens. It starts with a letter, and not with asyx-.',
    slug_taken: 'Another agent of your account has this slug. Choose another one.',
    agent_not_here: 'This agent is not on this computer. asyx agent list shows the ones that are.',
    unknown_command: 'Asyx does not know this command. Update asyx and try again.',
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console.',
    no_onty_plan: "This account has no Onty plan. The console's Plans page shows how to get one.",
});
const TOKEN_REFUSALS = Object.freeze({
    no_onty_plan: REFUSALS.no_onty_plan,
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console: https://www.asyx.ai/console/devices',
    not_an_active_computer: "This agent's computer is not approved on your Asyx account. Run asyx setup.",
    agent_paused: 'This agent is paused. Resume it in the Asyx console.',
    agent_removed: 'This agent was removed. Removing an agent is for good.',
    no_onty: 'This is an independent agent and belongs to no app. To get a token, name the app it is for and the address of that app.',
    app_removed: 'The app this agent belongs to was removed, and the agent with it. asyx app list shows the apps of this computer.',
    create_in_progress: 'This agent is still being created. Ask again in a moment.',
    identity_refused: "The certificate that sent this request is not this agent's current certificate.",
    internal_error: 'Something went wrong at Asyx. Ask again in a moment.',
});
const SIGN_INS_PER_HOUR = 60;
const START_LIFE_MS = 300_000;
const CODE_LIFE_MS = 60_000;
const SIGN_IN_REFUSALS = Object.freeze({
    identity_refused: "The certificate that sent this request is not this Onty's current certificate.",
    bad_request: REFUSALS.bad_request,
    bad_request_value: "The sign-in's request value must be 22 to 128 letters, digits, - or _. No sign-in was started.",
    too_many_sign_ins: `Asyx starts at most ${SIGN_INS_PER_HOUR} sign-ins in an hour for one Onty. No sign-in was started.`,
    code_not_valid: 'This sign-in code does not work: it was used, it has ended, or it was not made for a sign-in that this Onty started. Start the sign-in again.',
    not_onty: 'Only Onty signs people in through Asyx, and this is an app of your own. Nothing was changed.',
    onty_removed: 'This Onty was removed.',
    create_in_progress: 'This Onty is still being created. Start the sign-in again in a moment.',
    no_onty_plan: REFUSALS.no_onty_plan,
    agents_off: TOKEN_REFUSALS.agents_off,
    not_an_active_computer: "This Onty's computer is not approved on your Asyx account. Run asyx setup.",
    internal_error: 'Something went wrong at Asyx. Start the sign-in again in a moment.',
});
const RENEWAL_MS = 600_000;
const RENEW_REFUSALS = Object.freeze({
    identity_refused: 'The certificate that sent this request is not the current one of this {app}. Nothing was changed.',
    bad_request: REFUSALS.bad_request,
    csr_invalid: 'The certificate request must name exactly one thing: the id of the {app} it is for. Nothing was changed.',
    bad_id: 'The request does not say which agent or app the new key is for. Nothing was changed.',
    not_on_this_computer: 'This {app} was not made on this computer. Nothing was changed.',
    agent_removed: 'This agent was removed. Removing an agent is for good.',
    onty_removed: 'This {app} was removed.',
    agent_paused: 'This agent is paused. Resume it in the Asyx console.',
    agents_off: TOKEN_REFUSALS.agents_off,
    no_onty_plan: REFUSALS.no_onty_plan,
});
const SIGN_IN_PAGE = 'https://www.asyx.ai/www/onty/signin';
const SIGN_IN_VALUE = /^[A-Za-z0-9_-]{22,128}$/;
const STAND_IN_KEY = 'stand-in';
const STAND_IN_ACCOUNT = 'stand-in';
const STOP_THE_CERTIFICATE = ['agents_off', 'not_an_active_computer', 'agent_paused', 'agent_removed', 'app_removed'];
const keptFull = (plan, limit) => (limit === 0 ? `Your Onty plan, ${plan}, does not include agents.` : `Your plan, ${plan}, keeps at most ${limit} ${limit === 1 ? 'agent' : 'agents'}. Remove one in the Asyx console.`);
const activeFull = (plan, limit) => (limit === 0 ? `Your Onty plan, ${plan}, does not include active agents.`
    : limit === 1 ? `The 1 active agent of your plan, ${plan}, is in use. Pause it in the Asyx console.` : `All ${limit} active agents of your plan, ${plan}, are in use. Pause one in the Asyx console.`);
const VISIT_REFUSALS = Object.freeze({
    bad_app: 'The request does not name the app to visit by its id. No token was given.',
    bad_door: 'The request does not name the address of the app as Asyx takes it: https, or http on this computer itself, the host in small letters, a port only when it is another than the usual one, and nothing after it. No token was given.',
    app_not_found: 'No app that accepts agents has this id. No token was given.',
    app_not_active: 'This app does not work now, so there is no token for it.',
    app_takes_no_visits: 'Apps of this kind take no visits from agents yet. No token was given.',
    too_many_visits: 'This agent asked for tokens for 100 different apps in the last hour, and Asyx takes no more than that in an hour. No token was given. Try again later.',
});
const INDEPENDENT_AGENTS = 100;
const VISIT_MINUTES = 5;
const VISIT_RENEW_MINUTES = 4;
const APPS_PAGE = 'https://www.asyx.ai/console/apps';
const appsFull = (plan, limit, held) => {
    const who = held.map((s) => `"${s.name}" on the computer ${s.computerId}`);
    if (limit === 0)
        return `Your Onty plan, ${plan}, does not include an app that accepts agents yet.`;
    return limit === 1 && held.length === 1 ? `Your plan, ${plan}, includes 1 Onty, and ${who[0]} has its place. To free it, remove that Onty under Apps in the Asyx console: ${APPS_PAGE}`
        : `Your plan, ${plan}, includes ${limit} Onty, and these have the places: ${who.join(', ')}. To free one, remove it under Apps in the Asyx console: ${APPS_PAGE}`;
};
const permanentName = (computerId, agentId) => `asyx-agt-${computerId.slice(4, 8)}-${agentId.slice(6)}`;
const goodSlug = (slug) => typeof slug === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(slug) && !slug.startsWith('asyx-');
const wordOf = (made, id = '') => (made?.agentId || id.startsWith('agent_') ? 'agent' : made && !made.own ? 'Onty' : 'app');
const inWords = (sentence, word) => sentence.replaceAll('{app}', word);
const refusal = (error, more = {}) => ({ ok: false, error, message: REFUSALS[error] || error, ...more });
function nameOf({ name }) {
    if (name === undefined || name === null)
        return undefined;
    const n = String(name).trim();
    return n && [...n].length <= 64 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(n) ? n : null;
}
const certificateFor = (csrPem) => standInCertificateFor(csrPem);
function createStandIn(settings = {}) {
    const started = new Map();
    const codes = new Map();
    const starts = new Map();
    const newKeys = new Map();
    const renewals = new WeakMap();
    const renewalOf = (made) => { if (!renewals.has(made))
        renewals.set(made, { pending: null, ended: new Set() }); return renewals.get(made); };
    const madeWith = (id) => asyx.agentsMade.find((a) => a.agentId === id) || asyx.appsMade.find((s) => s.appId === id);
    function replaceCertificate(made, { certificatePem, publicKey }) {
        const r = renewalOf(made);
        r.ended.add(made.certificatePem);
        if (r.pending && r.pending.certificatePem !== certificatePem)
            r.ended.add(r.pending.certificatePem);
        r.pending = null;
        Object.assign(made, { certificatePem }, made.appId && made.ref ? { publicKey } : {});
    }
    function endUnused(made) {
        const r = renewalOf(made);
        if (r.pending && r.pending.until <= Date.now()) {
            r.ended.add(r.pending.certificatePem);
            r.pending = null;
        }
    }
    function openSignInPage(address) {
        const no = (outcome) => { throw Object.assign(new Error(`The page at asyx.ai does not sign in: ${outcome}`), { code: outcome }); };
        const [page, query] = String(address).split('?');
        const q = new URLSearchParams(query);
        const [onty, state, request] = ['onty', 'state', 'request'].map((n) => q.get(n) ?? '');
        if (page !== SIGN_IN_PAGE || !onty || !SIGN_IN_VALUE.test(state) || !SIGN_IN_VALUE.test(request))
            no('bad_request');
        const key = `${onty} ${request}`;
        if (!(started.get(key) > Date.now()))
            no('not_started');
        const made = asyx.appsMade.find((s) => s.appId === onty);
        if (!made || made.removed)
            no('onty_removed');
        const code = randomBytes(32).toString('base64url');
        codes.set(code, { key, until: Date.now() + CODE_LIFE_MS });
        return { code, state };
    }
    const asyx = {
        reachable: true, approved: true, agents: true, plan: { name: 'Stand-in', agents: 10 }, agentsAndApps: true, answer: null, statusQuestion: true, approvalQuestion: true,
        tokenHours: { lasts: 12, renewAfter: 6 }, tokenRefusal: null, usageRefused: false, certificatesStopped: false,
        signInRefusal: null, person: { email: 'owner@example.com', how: 'passkey' },
        ...settings,
        agentsMade: [], appsMade: [], requests: [], connections: 0, approvalLinks: [],
        approve(code = asyx.approvalLinks.at(-1)?.code) {
            const link = asyx.approvalLinks.find((l) => l.code === code);
            if (!link)
                throw new Error('the stand-in gave no approval link with this code');
            link.state = 'approved';
            asyx.agents = true;
        },
        get ticketKeys() { return [{ ...standInTicketKey.publicJwk(), kid: STAND_IN_KEY, use: 'sig', alg: 'RS256' }]; },
        openSignInPage,
        transport: async (computer) => {
            const { MemoryTransport } = await import('@asyx/mqtt-client');
            const own = `asyx/agents/clients/${computer.id}`;
            const question = `asyx/tunnel/clients/${computer.id}/cmd/identity/agents_status`;
            const approval = `asyx/tunnel/clients/${computer.id}/cmd/identity/onty_approval`;
            const ack = `asyx/tunnel/clients/${computer.id}/evt/ack`;
            const isOnty = computer.id.startsWith('app_');
            const isAgent = computer.id.startsWith('agent_');
            const never = () => new Promise(() => { });
            let presented = null;
            if (isOnty || isAgent)
                try {
                    presented = fs.readFileSync(computer.certPath, 'utf8');
                }
                catch { }
            const ended = () => { const made = madeWith(computer.id); if (!made)
                return false; endUnused(made); return renewalOf(made).ended.has(presented); };
            return new (class extends MemoryTransport {
                get questionMs() { return 1_000; }
                async connect(options) {
                    asyx.connections += 1;
                    return super.connect(options);
                }
                async admits() {
                    if (!asyx.reachable)
                        return 'no answer';
                    if (ended())
                        return 'refused';
                    if (isAgent)
                        return asyx.certificatesStopped && STOP_THE_CERTIFICATE.includes(tokenAnswer().error) ? 'refused' : 'accepted';
                    const counts = !isOnty || (asyx.agents && asyx.appsMade.some((s) => s.appId === computer.id && !s.removed));
                    return asyx.approved && counts ? 'accepted' : 'refused';
                }
                async subscribe(filter, qos) {
                    if (!asyx.agents && filter !== ack && !isAgent) {
                        await super.end();
                        return never();
                    }
                    return super.subscribe(filter, qos);
                }
                async publish(packet) {
                    if (packet.topic === question)
                        return this.identityQuestion(packet);
                    if (packet.topic === approval)
                        return this.approvalQuestion(packet);
                    if (!asyx.agents && !isAgent) {
                        await super.end();
                        return never();
                    }
                    const message = JSON.parse(packet.payload);
                    asyx.requests.push({ topic: packet.topic, message });
                    const op = packet.topic.split('/').at(-1);
                    const made = madeWith(computer.id);
                    if (made) {
                        endUnused(made);
                        const { pending } = renewalOf(made);
                        if (pending && pending.certificatePem === presented)
                            replaceCertificate(made, pending);
                    }
                    const standard = () => standardAnswer(op, message);
                    const data = await (asyx.answer ? asyx.answer(message, { topic: packet.topic, standard }) : standard());
                    if (data)
                        await super.publish({ topic: `${own}/evt/ack`, payload: JSON.stringify({ type: 'identity_ack', v: 1, requestId: message.requestId ?? null, ts: Date.now(), instanceId: message.instanceId, data: { op: ['renew', 'renew_confirm', 'new_key'].includes(op) ? `identity_${op}` : ['create_app', 'create_service'].includes(op) ? 'app_create' : op === 'remove_app' ? 'app_remove' : `${op.startsWith('sign_in_') ? 'app' : 'agent'}_${op}`, ...data } }) });
                    return undefined;
                }
                async identityQuestion(packet) {
                    const message = JSON.parse(packet.payload);
                    asyx.requests.push({ topic: packet.topic, message });
                    if (!asyx.statusQuestion)
                        return undefined;
                    const standard = () => ({ ok: true, agents: asyx.agents ? 'on' : 'off', ontyPlan: asyx.plan ? 'yes' : 'no', ...(asyx.plan ? {} : { message: REFUSALS.no_onty_plan }) });
                    const data = typeof asyx.statusQuestion === 'function' ? await asyx.statusQuestion(message, { standard }) : standard();
                    if (data)
                        await super.publish({ topic: ack, payload: JSON.stringify({ type: 'identity_ack', v: 1, requestId: message.requestId ?? null, ts: Date.now(), instanceId: message.instanceId, data: { op: 'agents_status', ...data } }) });
                    return undefined;
                }
                async approvalQuestion(packet) {
                    const message = JSON.parse(packet.payload);
                    asyx.requests.push({ topic: packet.topic, message });
                    if (!asyx.approvalQuestion)
                        return undefined;
                    const standard = () => {
                        if (!asyx.plan)
                            return { ok: false, error: 'plan_refused', reason: 'no_plan', message: REFUSALS.no_onty_plan };
                        if (typeof message.ticket === 'string')
                            return { ok: true, state: asyx.approvalLinks.find((l) => l.ticket === message.ticket)?.state ?? 'expired' };
                        if (asyx.agents)
                            return { ok: true, confirmed: true };
                        const ticket = randomBytes(32).toString('base64url');
                        const code = ticket.slice(0, 4).toUpperCase() + '-' + ticket.slice(4, 8).toUpperCase();
                        asyx.approvalLinks.push({ ticket, code, state: 'open', licence: message.licence === true });
                        const link = `https://www.asyx.ai/approve?${new URLSearchParams({ clientId: computer.id, ticket, v: '2', onty: '1' })}`;
                        return { ok: false, error: 'not_confirmed', link, code, expiresInSeconds: 3600, message: 'Agents are off for this computer. Open the link and enter the code on the approval page to approve Onty and its agents on it.' };
                    };
                    const data = typeof asyx.approvalQuestion === 'function' ? await asyx.approvalQuestion(message, { standard }) : standard();
                    if (data)
                        await super.publish({ topic: ack, payload: JSON.stringify({ type: 'identity_ack', v: 1, requestId: message.requestId ?? null, ts: Date.now(), instanceId: message.instanceId, data: { op: 'onty_approval', ...data } }) });
                    return undefined;
                }
            })();
            async function standardAnswer(op, message) {
                if (op === 'create_service')
                    return refusal('use_app_create');
                if (isOnty && (op === 'create_app' || op === 'remove_app'))
                    return refusal('computers_only', { message: 'Only a computer can create or remove an app.' });
                if (isAgent && op === 'token')
                    return tokenAnswer(message);
                if ((isOnty || isAgent) && (op === 'renew' || op === 'renew_confirm'))
                    return renewAnswer(op, message);
                if (!isOnty && !isAgent && op === 'new_key')
                    return newKeyAnswer(message);
                if (op === 'sign_in_start' || op === 'sign_in_exchange')
                    return isOnty ? signInAnswer(op, message) : refusal('unknown_command');
                if ((isOnty || isAgent) && op === 'rename')
                    return refusal('computers_only', { message: "Only an agent's own computer can change its slug." });
                if (isOnty || isAgent)
                    return refusal(op === 'create' ? 'computers_only' : 'unknown_command');
                if (op === 'create_app')
                    return appAnswer(message);
                if (op === 'remove_app')
                    return removeAnswer(message);
                if (op === 'rename')
                    return renameAnswer(message);
                if (op === 'list')
                    return { ok: true, agents: asyx.agentsMade.filter((a) => a.computerId === computer.id).map((a) => ({ agentId: a.agentId, name: a.name, slug: a.slug ?? null, ...(isGone(a) ? { removed: true } : {}) })) };
                if (!asyx.plan)
                    return refusal('no_onty_plan');
                if (!message.requestId)
                    return refusal('bad_request');
                const slug = message.slug ?? null;
                if (slug !== null && !goodSlug(slug))
                    return refusal('bad_slug');
                const gone = (a) => a.removed || asyx.appsMade.some((s) => s.removed && s.appId === a.appId);
                const standing = asyx.agentsMade.filter((a) => !gone(a));
                let agent = asyx.agentsMade.find((a) => a.requestId === message.requestId);
                if (agent && gone(agent))
                    return refusal('agent_removed', { message: 'The agent made by this request was removed.' });
                const repeated = Boolean(agent);
                if (!agent) {
                    const ontys = asyx.appsMade.filter((s) => !s.removed && s.computerId === computer.id);
                    const given = (message.app ?? null) !== null;
                    const onty = given ? ontys.find((s) => s.appId === message.app) : undefined;
                    if (given && !onty)
                        return refusal('app_not_here');
                    if (onty?.own)
                        return refusal('app_has_no_agents');
                    const limit = asyx.plan.agents;
                    if (limit !== null && standing.length >= limit)
                        return refusal('agents_limit_reached', { limit, plan: asyx.plan.name, message: keptFull(asyx.plan.name, limit) });
                    const active = asyx.plan.active ?? null;
                    if (active !== null && standing.length >= active)
                        return refusal('active_agents_limit_reached', { limit: active, plan: asyx.plan.name, message: activeFull(asyx.plan.name, active) });
                    if (slug !== null && slugTaken(slug))
                        return refusal('slug_taken');
                    agent = { requestId: message.requestId, name: null, slug, computerId: computer.id, ...(onty ? { appId: onty.appId } : {}) };
                    const { id, certificatePem } = await certificateFor(message.csrPem);
                    Object.assign(agent, { agentId: id, name: permanentName(computer.id, id), certificatePem });
                    asyx.agentsMade.push(agent);
                }
                const { requestId, paused: _, removed: __, ...made } = agent;
                const independent = asyx.agentsMade.filter((a) => !a.appId && !gone(a));
                const place = agent.appId ? {} : { place: { number: independent.indexOf(agent) + 1, of: INDEPENDENT_AGENTS, plan: 'Agents & Apps' } };
                return { ok: true, ...made, ...place, endpoint: 'your-endpoint.iot.region.amazonaws.com', ...(repeated ? { repeated: true } : {}) };
            }
            function slugTaken(slug, but) { return asyx.agentsMade.some((a) => a !== but && a.slug === slug && !isGone(a)); }
            function renameAnswer({ agentId, slug, clear }) {
                const agent = asyx.agentsMade.find((a) => a.agentId === agentId && a.computerId === computer.id);
                if (!agent)
                    return refusal('agent_not_here');
                if (isGone(agent))
                    return refusal('agent_removed', { message: RENEW_REFUSALS.agent_removed });
                const next = clear === true ? null : slug;
                if (next !== null && !goodSlug(next))
                    return refusal('bad_slug');
                if (next !== null && slugTaken(next, agent))
                    return refusal('slug_taken');
                const unchanged = (agent.slug ?? null) === next;
                agent.slug = next;
                return { ok: true, agentId, name: agent.name, slug: next, ...(unchanged ? { unchanged: true } : {}) };
            }
            async function requested(csrPem, id) {
                try {
                    const c = await certificateFor(csrPem);
                    return c.id === id ? c : null;
                }
                catch {
                    return null;
                }
            }
            function answerFor(id, more) { return { ok: true, ...(id.startsWith('agent_') ? { agentId: id } : { appId: id }), ...more }; }
            function isGone(made) { return made.removed || asyx.appsMade.some((s) => s.removed && s.appId === made.appId); }
            function renewalRefused(code, id = computer.id) { return refusal(code, { message: inWords(RENEW_REFUSALS[code], wordOf(madeWith(id), id)) }); }
            async function renewAnswer(op, { requestId, csrPem }) {
                const made = madeWith(computer.id);
                if (!made)
                    return renewalRefused('identity_refused');
                if (isGone(made))
                    return renewalRefused(isAgent ? 'agent_removed' : 'onty_removed');
                if (presented !== null && presented !== made.certificatePem)
                    return renewalRefused('identity_refused');
                if (op === 'renew_confirm')
                    return answerFor(computer.id, { current: true });
                if (made.paused)
                    return renewalRefused('agent_paused');
                if (!asyx.agents)
                    return renewalRefused('agents_off');
                if (!requestId)
                    return renewalRefused('bad_request');
                const c = await requested(csrPem, computer.id);
                if (!c)
                    return renewalRefused('csr_invalid');
                const r = renewalOf(made);
                if (r.pending?.publicKey !== c.publicKey) {
                    if (r.pending)
                        r.ended.add(r.pending.certificatePem);
                    r.pending = { certificatePem: c.certificatePem, publicKey: c.publicKey, until: Date.now() + RENEWAL_MS };
                }
                return answerFor(computer.id, { certificatePem: r.pending.certificatePem, endpoint: 'your-endpoint.iot.region.amazonaws.com', pendingUntil: new Date(r.pending.until).toISOString() });
            }
            async function newKeyAnswer({ requestId, id, csrPem }) {
                if (!asyx.plan)
                    return renewalRefused('no_onty_plan');
                if (!requestId)
                    return renewalRefused('bad_request');
                if (!/^(agent|app)_[0-9A-F]{12}$/.test(id ?? ''))
                    return renewalRefused('bad_id');
                const c = await requested(csrPem, id);
                if (!c)
                    return renewalRefused('csr_invalid', id);
                const made = madeWith(id);
                if (made?.computerId !== computer.id)
                    return renewalRefused('not_on_this_computer', id);
                if (isGone(made))
                    return renewalRefused(id.startsWith('agent_') ? 'agent_removed' : 'onty_removed', id);
                if (newKeys.get(id) !== c.publicKey) {
                    newKeys.set(id, c.publicKey);
                    replaceCertificate(made, c);
                }
                return answerFor(id, { certificatePem: made.certificatePem, endpoint: 'your-endpoint.iot.region.amazonaws.com' });
            }
            function tokenAnswer({ usage, app = null, door = null } = {}) {
                const no = (code) => refusal(code, { message: TOKEN_REFUSALS[code] ?? VISIT_REFUSALS[code], ...(code === 'too_many_visits' ? { limit: 100 } : {}) });
                const visit = app !== null || door !== null;
                const agent = asyx.agentsMade.find((a) => a.agentId === computer.id);
                const onty = agent && asyx.appsMade.find((s) => s.appId === agent.appId);
                if (asyx.tokenRefusal)
                    return no(asyx.tokenRefusal);
                if (!agent)
                    return no('identity_refused');
                if (agent.removed || onty?.removed)
                    return no('agent_removed');
                if (!asyx.plan)
                    return no('no_onty_plan');
                if (!asyx.approved)
                    return no('not_an_active_computer');
                if (!asyx.agents)
                    return no('agents_off');
                if (agent.paused)
                    return no('agent_paused');
                if (!onty && !visit)
                    return no('no_onty');
                let to = onty;
                if (visit) {
                    if (typeof app !== 'string' || !/^app_[0-9A-F]{12}$/.test(app))
                        return no('bad_app');
                    if (addressOf(door) === null || addressOf(door) !== door)
                        return no('bad_door');
                    to = asyx.appsMade.find((s) => s.appId === app);
                    if (!to)
                        return no('app_not_found');
                    if (to.removed)
                        return no('app_not_active');
                    if (!to.own)
                        return no('app_takes_no_visits');
                }
                const iat = Math.floor(Date.now() / 1000);
                const { lasts, renewAfter } = asyx.tokenHours;
                const [life, renew] = visit ? [VISIT_MINUTES * 60, VISIT_RENEW_MINUTES * 60] : [lasts * 3600, renewAfter * 3600];
                const { kty, crv, x, y } = new X509Certificate(agent.certificatePem).publicKey.export({ format: 'jwk' });
                const claims = { iss: ISSUER, aud: to.appId, ...(visit ? { door } : {}), sub: agent.agentId, use: 'agent', account: STAND_IN_ACCOUNT, computer: agent.computerId,
                    name: permanentName(agent.computerId, agent.agentId), ...(onty ? { home: onty.appId } : {}), same_account: true, ...(agent.slug ? { slug: agent.slug } : {}), cnf: { jwk: { kty, crv, x, y } }, iat, exp: iat + life, jti: randomUUID() };
                const body = [{ alg: 'RS256', typ: 'JWT', kid: STAND_IN_KEY }, claims].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.');
                const at = (s) => new Date(s * 1000).toISOString();
                return { ok: true, agentId: agent.agentId, appId: to.appId, token: `${body}.${standInTicketKey.sign(body)}`, expiresAt: at(claims.exp), renewAt: at(iat + renew), name: agent.name, slug: agent.slug ?? null, ...(visit ? { door } : {}), ...(usage === undefined ? {} : { usage: visit || asyx.usageRefused ? 'refused' : 'taken' }) };
            }
            function signInAnswer(op, { requestId, requestValue, code }) {
                const no = (error) => refusal(error, { message: SIGN_IN_REFUSALS[error] });
                const now = Date.now();
                const at = (ms) => new Date(ms).toISOString();
                const onty = asyx.appsMade.find((s) => s.appId === computer.id);
                if (asyx.signInRefusal)
                    return no(asyx.signInRefusal);
                if (!onty)
                    return no('identity_refused');
                if (!requestId)
                    return no('bad_request');
                if (onty.own)
                    return no('not_onty');
                if (onty.removed)
                    return no('onty_removed');
                if (!asyx.approved)
                    return no('not_an_active_computer');
                if (!asyx.agents)
                    return no('agents_off');
                if (!asyx.plan || asyx.plan.apps === 0)
                    return no('no_onty_plan');
                if (op === 'sign_in_start') {
                    if (typeof requestValue !== 'string' || !SIGN_IN_VALUE.test(requestValue))
                        return no('bad_request_value');
                    const hour = `${computer.id} ${Math.floor(now / 3_600_000)}`;
                    const before = starts.get(hour) ?? 0;
                    if (before >= SIGN_INS_PER_HOUR)
                        return no('too_many_sign_ins');
                    starts.set(hour, before + 1);
                    started.set(`${computer.id} ${requestValue}`, now + START_LIFE_MS);
                    return { ok: true, appId: computer.id, account: STAND_IN_ACCOUNT, expiresAt: at(now + START_LIFE_MS) };
                }
                const given = codes.get(code);
                if (!given || given.until <= now || !given.key.startsWith(`${computer.id} `))
                    return no('code_not_valid');
                codes.delete(code);
                if (!(started.get(given.key) > now))
                    return no('code_not_valid');
                started.delete(given.key);
                const iat = Math.floor(now / 1000);
                const { email, how } = asyx.person;
                const claims = { iss: ISSUER, aud: computer.id, sub: 'stand-in', use: 'person', email, account: STAND_IN_ACCOUNT, amr: [how], auth_time: iat - 60, request: given.key.split(' ')[1], iat, exp: iat + LIFE_SEC, jti: randomUUID() };
                const body = [{ alg: 'RS256', typ: 'JWT', kid: STAND_IN_KEY }, claims].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.');
                return { ok: true, appId: computer.id, ticket: `${body}.${standInTicketKey.sign(body)}`, expiresAt: at(claims.exp * 1000) };
            }
            function removeAnswer(message) {
                const app = asyx.appsMade.find((s) => s.appId === message.appId && s.computerId === computer.id);
                if (!app)
                    return refusal('app_not_here', { message: 'This app is not on this computer, so nothing was removed. asyx app list shows the apps of this computer.' });
                const own = app.own ? { own: true } : {};
                if (app.removed)
                    return { ok: true, appId: app.appId, name: app.name, ...own, state: 'removed', unchanged: true };
                app.removed = true;
                const agents = asyx.agentsMade.filter((a) => a.appId === app.appId && !a.removed);
                for (const a of agents)
                    a.removed = true;
                return { ok: true, appId: app.appId, name: app.name, ...own, state: 'removed', agentsRemoved: agents.length };
            }
            async function appAnswer(message) {
                if (![undefined, null, true, false].includes(message.own))
                    return refusal('bad_own');
                const own = message.own === true;
                if (own && !asyx.agentsAndApps)
                    return refusal('no_plan', { kind: 'agents', message: REFUSALS.no_agents_apps_plan });
                if (!own && !asyx.plan)
                    return refusal('plan_refused', { reason: 'no_plan', message: REFUSALS.no_plan });
                if (!message.requestId)
                    return refusal('bad_request');
                if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(message.ref ?? ''))
                    return refusal('bad_ref');
                const name = nameOf(message);
                if (name === null)
                    return refusal('invalid_name', { message: "An app's name has 1 to 64 characters and no line breaks or control characters." });
                if (own && name === undefined)
                    return refusal('app_name_needed');
                const { id, publicKey, certificatePem } = await certificateFor(message.csrPem);
                const standing = asyx.appsMade.filter((s) => !s.removed);
                let onty = standing.find((s) => s.ref === message.ref);
                if (onty && Boolean(onty.own) !== own) {
                    return refusal('app_other_kind', { appId: onty.appId, name: onty.name, message: `This ref belongs to ${onty.own ? 'an app of your own' : 'an Onty'} already, "${onty.name}" (${onty.appId}), and what an app is never changes. Nothing was changed. Use another ref.` });
                }
                if (onty && onty.computerId !== computer.id) {
                    return refusal('ref_on_other_computer', { computerId: onty.computerId, computerName: onty.computerId,
                        message: `This ${wordOf(onty)} already has its identity on another computer of your account, ${onty.computerId}. Nothing was changed. To use it here, remove it on that computer first, in the Asyx console.` });
                }
                if (onty && (onty.appId !== id || onty.publicKey !== publicKey))
                    return refusal('app_exists', { appId: onty.appId, name: onty.name, message: inWords(REFUSALS.app_exists, wordOf(onty)) });
                const repeated = Boolean(onty);
                if (!onty) {
                    const limit = asyx.plan?.apps ?? null;
                    const ontys = standing.filter((s) => !s.own);
                    if (!own && limit !== null && ontys.length >= limit) {
                        return refusal('plan_refused', { reason: 'apps_limit_reached', limit, plan: asyx.plan.name, message: appsFull(asyx.plan.name, limit, ontys), ontys: ontys.map((s) => ({ appId: s.appId, name: s.name, computerId: s.computerId, computer: s.computerId })) });
                    }
                    if (asyx.appsMade.some((s) => s.appId === id))
                        return refusal('app_id_taken');
                    onty = { appId: id, acceptsAgents: true, ...(own ? { own: true } : {}), ref: message.ref, name: name ?? computer.id, computerId: computer.id, publicKey, certificatePem };
                    asyx.appsMade.push(onty);
                }
                const { publicKey: _, removed: __, ...made } = onty;
                return { ok: true, ...made, endpoint: 'your-endpoint.iot.region.amazonaws.com', agents: asyx.agentsMade.filter((a) => a.appId === onty.appId && !a.removed).map((a) => a.agentId).sort(), ...(repeated ? { repeated: true } : {}) };
            }
        },
    };
    return asyx;
}
module.exports = { createStandIn, NO_PLAN_SENTENCE: REFUSALS.no_onty_plan };
