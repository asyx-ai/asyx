'use strict';
const tls = require('node:tls');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const { problem } = require('./errors.js');
const CONNECT_MS = 10_000;
const SUBSCRIBE_MS = 10_000;
const CLOSE_MS = 2_000;
const AGAIN_MS = 2_000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const topic = (id, rest) => `asyx/agents/clients/${id}/${rest}`;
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
            socket = tls.connect({ host: computer.endpoint, servername: computer.endpoint, port: 443, ALPNProtocols: ['x-amzn-mqtt-ca'], ca: fs.readFileSync(computer.caPath), cert: fs.readFileSync(computer.certPath), key: fs.readFileSync(computer.keyPath) });
            socket.once('secureConnect', () => { up = true; socket.write(Buffer.concat([Buffer.from([0x10, body.length]), body])); });
            socket.on('data', (d) => { got = Buffer.concat([got, d]); if (got.length >= 4)
                done(got[0] !== 0x20 || got[3] === 3 ? 'no answer' : got[3] === 0 ? 'accepted' : 'refused'); });
            socket.on('error', (e) => done(/alert (bad |unsupported |revoked |expired |unknown )?certificate|certificate (revoked|expired|unknown)/i.test(e.message) ? 'refused' : 'no answer'));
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
async function tryOpen(computer, makeTransport, deadline) {
    const left = (ms) => Math.min(ms, deadline - Date.now());
    const transport = await makeTransport(computer);
    const admits = transport.admits ? await transport.admits(left(CONNECT_MS)) : 'accepted';
    if (admits !== 'accepted')
        return { failed: admits === 'refused' ? 'not_approved' : 'unreachable' };
    const { MqttCore } = await import('@asyx/mqtt-core');
    const own = topic(computer.id, '');
    const core = new MqttCore(transport, { canPublish: (t) => t.startsWith(own), canSubscribe: (t) => t.startsWith(own) });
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
    transport.setClientId?.(`${computer.id}_agents_${randomBytes(4).toString('hex')}`);
    const connecting = core.connect({ clientId: computer.id, protocol: 'tls', port: 443, keepalive: 30, clean: true });
    const c = await within(connecting, left(CONNECT_MS));
    if (c.error || c.late) {
        connecting.then(close, () => { });
        return { failed: 'unreachable' };
    }
    const s = await within(Promise.race([core.subscribe(topic(computer.id, 'evt/#'), 1).then(() => 'ok', () => 'refused'), whenClosed().then((x) => (x.error ? 'lost' : 'refused'))]), left(SUBSCRIBE_MS));
    if (s.value !== 'ok') {
        await close();
        return { failed: s.value === 'refused' ? 'agents_off' : 'unreachable' };
    }
    return {
        link: {
            close,
            async ask(op, message, ms) {
                if (closed)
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
                        if (m.topic === topic(computer.id, 'evt/ack') && body?.type === 'identity_ack' && body.instanceId === instanceId && body.data && typeof body.data === 'object')
                            resolve(body.data);
                    });
                });
                const sent = core.publish({ topic: topic(computer.id, `cmd/identity/${op}`), payload: JSON.stringify({ type: `identity_${op}`, v: 1, ...message, instanceId }), qos: 1, retain: false });
                const r = await within(Promise.race([answer, sent.then(() => new Promise(() => { }), () => null), whenClosed().then(() => null)]), ms);
                stop();
                return r.value || null;
            },
        },
    };
}
async function openLink(computer, { transport = awsTransport, deadline, waitForAgentsMs, onWait }) {
    const until = Math.min(deadline, Date.now() + waitForAgentsMs);
    for (let first = true;; first = false) {
        const r = await tryOpen(computer, transport, deadline);
        if (r.link)
            return r.link;
        if (r.failed === 'not_approved' || Date.now() + AGAIN_MS > until)
            throw problem(r.failed);
        if (r.failed === 'unreachable' && first)
            throw problem('unreachable');
        if (first)
            onWait?.({ seconds: Math.ceil((until - Date.now()) / 1000) });
        await sleep(AGAIN_MS);
    }
}
module.exports = { openLink, sleep };
