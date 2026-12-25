'use strict';
const { randomBytes } = require('node:crypto');
const { problem } = require('./errors.js');
const { OneConnection, CERTIFICATE_REFUSED } = require('./one-connection.js');
const { connectTls, secureContextFor, identityFiles, connectionFor } = require('./keys.js');
const CONNECT_MS = 10_000;
const SUBSCRIBE_MS = 10_000;
const CLOSE_MS = 2_000;
const AGAIN_MS = 2_000;
const IDENTITY_QUESTIONS = Object.freeze(['agents_status', 'onty_approval']);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const SPACES = Object.freeze({
    agents: {
        filter: (id) => `asyx/agents/clients/${id}/evt/#`, ack: (id) => `asyx/agents/clients/${id}/evt/ack`,
        command: (id, op) => `asyx/agents/clients/${id}/cmd/identity/${op}`, may: (id, t) => t.startsWith(`asyx/agents/clients/${id}/`),
    },
    own: {
        filter: (id) => `asyx/agents/clients/${id}/evt/#`, ack: (id) => `asyx/agents/clients/${id}/evt/ack`,
        command: (id, op) => `asyx/agents/clients/${id}/cmd/identity/${op}`, may: (id, t) => t.startsWith(`asyx/agents/clients/${id}/`), exactId: true,
    },
    identity: {
        filter: (id) => `asyx/tunnel/clients/${id}/evt/ack`, ack: (id) => `asyx/tunnel/clients/${id}/evt/ack`,
        command: (id, op) => (IDENTITY_QUESTIONS.includes(op) ? `asyx/tunnel/clients/${id}/cmd/identity/${op}` : null),
        may: (id, t) => IDENTITY_QUESTIONS.some((op) => t === `asyx/tunnel/clients/${id}/cmd/identity/${op}`) || t === `asyx/tunnel/clients/${id}/evt/ack`,
    },
});
const QUESTION_MS = 10_000;
async function within(promise, ms) {
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r({ late: true }), Math.max(0, ms)); });
    try {
        return await Promise.race([promise.then((value) => ({ value }), (error) => ({ error: error || new Error('failed') })), late]);
    }
    finally {
        clearTimeout(timer);
    }
}
const KEY_CODES = ['key_try_again', 'key_run_setup', 'key_reinstall_asyx'];
function askAws(computer, clientId, ms) {
    return new Promise((resolve) => {
        let socket;
        const done = (v) => { clearTimeout(timer); socket?.destroy(); resolve(v); };
        const timer = setTimeout(() => done('no answer'), Math.max(0, ms));
        try {
            let up = false;
            let got = Buffer.alloc(0);
            const id = Buffer.from(clientId);
            const body = Buffer.concat([Buffer.from([0, 4]), Buffer.from('MQTT'), Buffer.from([4, 2, 0, 30, 0, id.length]), id]);
            socket = connectTls(computer);
            socket.once('secureConnect', () => { up = true; socket.write(Buffer.concat([Buffer.from([0x10, body.length]), body])); });
            socket.on('data', (d) => { got = Buffer.concat([got, d]); if (got.length >= 4)
                done(got[0] !== 0x20 || got[3] === 3 ? 'no answer' : got[3] === 0 ? 'accepted' : 'refused'); });
            socket.on('error', (e) => done(e?.name === 'KeyError' ? e.code : CERTIFICATE_REFUSED.test(e.message) ? 'refused' : 'no answer'));
            socket.once('close', () => done(up ? 'refused' : 'no answer'));
        }
        catch {
            done('no answer');
        }
    });
}
async function awsTransport(computer) {
    const { AwsIotTransport } = await import('@asyx/mqtt-broker-aws');
    return new (class extends AwsIotTransport {
        constructor() { super(undefined, { secureContext: (cfg) => secureContextFor(identityFiles(cfg.dir)), connection: connectionFor }); }
        async forceReconnect() { }
        connect(options) {
            const ours = { HOME: computer.home, ASYX_CLIENT_ID: computer.id, ASYX_MQTT_CLIENTID_MODE: 'unique' };
            const before = Object.fromEntries(Object.keys(ours).map((k) => [k, process.env[k]]));
            Object.assign(process.env, ours);
            try {
                return super.connect(options);
            }
            finally {
                for (const [k, v] of Object.entries(before)) {
                    if (v === undefined)
                        delete process.env[k];
                    else
                        process.env[k] = v;
                }
            }
        }
        admits(ms) {
            return askAws(computer, `${computer.id}_agents_${randomBytes(4).toString('hex')}`, ms);
        }
    })();
}
async function tryOpen(computer, makeTransport, deadline, space = SPACES.agents) {
    const left = (ms) => Math.min(ms, deadline - Date.now());
    const transport = await makeTransport(computer);
    const admits = transport.admits ? await transport.admits(left(CONNECT_MS)) : 'accepted';
    if (KEY_CODES.includes(admits))
        return { failed: admits };
    if (admits !== 'accepted')
        return { failed: admits === 'refused' ? 'not_approved' : 'unreachable' };
    const { MqttCore } = await import('@asyx/mqtt-core');
    const may = (t) => space.may(computer.id, t);
    const core = new MqttCore(transport, { canPublish: may, canSubscribe: may });
    let closed = null;
    const onClosed = new Set();
    transport.onConnect(() => { });
    transport.onDisconnect((error) => { closed ||= { error }; for (const f of [...onClosed])
        f(); });
    const whenClosed = () => new Promise((r) => { if (closed)
        r(closed);
    else
        onClosed.add(() => r(closed)); });
    const close = () => within(core.end(), CLOSE_MS);
    if (!space.exactId)
        transport.setClientId?.(`${computer.id}_agents_${randomBytes(4).toString('hex')}`);
    const connecting = core.connect({ clientId: computer.id, protocol: 'tls', port: 443, keepalive: 30, clean: true });
    const c = await within(connecting, left(CONNECT_MS));
    if (c.error || c.late) {
        connecting.then(close, () => { });
        transport.abort?.();
        if (KEY_CODES.includes(c.error?.keyCode))
            return { failed: c.error.keyCode };
        return { failed: c.error?.refused ? 'not_approved' : 'unreachable' };
    }
    const s = await within(Promise.race([core.subscribe(space.filter(computer.id), 1).then(() => 'ok', () => 'refused'), whenClosed().then((x) => (x.error ? 'lost' : 'refused'))]), left(SUBSCRIBE_MS));
    if (s.value !== 'ok') {
        await close();
        return { failed: s.value === 'refused' ? 'agents_off' : 'unreachable' };
    }
    return {
        link: {
            close,
            questionMs: Number.isFinite(transport.questionMs) ? transport.questionMs : QUESTION_MS,
            async ask(op, message, ms) {
                if (closed || !space.command(computer.id, op))
                    return null;
                const instanceId = `sdk-${randomBytes(8).toString('hex')}`;
                let stop;
                const answer = new Promise((resolve) => {
                    stop = core.onMessage((m) => {
                        let body;
                        try {
                            body = JSON.parse(Buffer.from(m.payload).toString('utf8'));
                        }
                        catch {
                            return;
                        }
                        if (m.topic === space.ack(computer.id) && body?.type === 'identity_ack' && body.instanceId === instanceId && body.data && typeof body.data === 'object')
                            resolve(body.data);
                    });
                });
                const sent = core.publish({ topic: space.command(computer.id, op), payload: JSON.stringify({ type: `identity_${op}`, v: 1, ...message, instanceId }), qos: 1, retain: false });
                const r = await within(Promise.race([answer, sent.then(() => new Promise(() => { }), () => null), whenClosed().then(() => null)]), ms);
                stop();
                return r.value || null;
            },
        },
    };
}
const askAgentsStatus = (computer, options) => askIdentity(computer, 'agents_status', {}, options);
const askOntyApproval = (computer, options, message = {}) => askIdentity(computer, 'onty_approval', message, options);
async function askIdentity(computer, op, message, { transport = awsTransport, deadline }) {
    const until = Math.min(deadline, Date.now() + QUESTION_MS + CONNECT_MS);
    let r;
    try {
        r = await tryOpen(computer, transport, until, SPACES.identity);
    }
    catch {
        return { failed: 'unreachable' };
    }
    if (!r.link)
        return { failed: r.failed === 'not_approved' || KEY_CODES.includes(r.failed) ? r.failed : 'unreachable' };
    try {
        return { data: await r.link.ask(op, message, Math.min(r.link.questionMs, until - Date.now())) };
    }
    catch {
        return { data: null };
    }
    finally {
        await r.link.close();
    }
}
async function askOnce(identity, op, message, { transport = (i) => new OneConnection(i), deadline, waitMs, onWait, stopped }) {
    const until = Math.min(deadline, Date.now() + waitMs);
    for (let first = true;; first = false) {
        const r = await tryOpen(identity, transport, deadline, SPACES.own);
        if (r.link) {
            try {
                return await r.link.ask(op, message, deadline - Date.now());
            }
            finally {
                await r.link.close();
            }
        }
        if (r.failed === 'unreachable' || KEY_CODES.includes(r.failed))
            throw problem(r.failed);
        if (Date.now() + AGAIN_MS > until)
            throw problem(stopped);
        if (first)
            onWait?.({ seconds: Math.ceil((until - Date.now()) / 1000) });
        await sleep(AGAIN_MS);
    }
}
async function openLink(computer, { transport = awsTransport, deadline, waitForAgentsMs, onWait, whenAgentsOff }) {
    let until = Math.min(deadline, Date.now() + waitForAgentsMs);
    let known = null;
    for (let first = true;; first = false) {
        const r = await tryOpen(computer, transport, deadline);
        if (r.link)
            return r.link;
        if (KEY_CODES.includes(r.failed))
            throw problem(r.failed);
        if (r.failed === 'agents_off' && first && whenAgentsOff) {
            known = await whenAgentsOff();
            until = Math.min(deadline, Date.now() + waitForAgentsMs);
        }
        if (r.failed === 'not_approved' || Date.now() + AGAIN_MS > until)
            throw r.failed === 'agents_off' && known?.ontyPlan === 'yes' ? problem('agents_off_with_plan') : problem(r.failed);
        if (r.failed === 'unreachable' && first)
            throw problem('unreachable');
        if (first)
            onWait?.({ seconds: Math.ceil((until - Date.now()) / 1000), ...(known?.ontyPlan ? { ontyPlan: known.ontyPlan } : {}) });
        await sleep(AGAIN_MS);
    }
}
module.exports = { openLink, askAgentsStatus, askOntyApproval, askOnce, sleep, within };
