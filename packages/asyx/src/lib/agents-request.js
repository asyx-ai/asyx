import { randomBytes, randomUUID } from 'node:crypto';
import { loadAwsIotConfig } from './aws-iot-config.js';
import { credentialsFor, tlsOptions, connectionMaker } from './keys.js';
export class RequestFailed extends Error {
    constructor(code, message) { super(message); this.name = 'RequestFailed'; this.code = code; }
}
const WORDS = {
    not_set_up: 'This computer is not set up yet. Run asyx setup.',
    not_approved: "Asyx did not accept this computer's certificate. If the computer was removed from your account, run asyx setup again.",
    agents_off: 'Agents are off for this computer. Turn them on for it on the Computers page of the Asyx console.',
    unreachable: 'Asyx cannot be reached. Check the network connection and try again.',
    no_answer: 'Asyx did not answer in time. Try again.',
};
const failed = (code) => new RequestFailed(code, WORDS[code]);
export function computerCredentials() {
    const before = process.env.ASYX_CLIENT_ID;
    delete process.env.ASYX_CLIENT_ID;
    try {
        const c = loadAwsIotConfig();
        if (!c.clientId.startsWith('cli_'))
            throw new Error('not a computer');
        const { clientId: id, endpoint, tls } = credentialsFor(c);
        return { id, endpoint, tls };
    }
    catch {
        throw failed('not_set_up');
    }
    finally {
        if (before !== undefined)
            process.env.ASYX_CLIENT_ID = before;
    }
}
async function mqttConnect(options, open) {
    const { default: mqtt } = await import('mqtt');
    return open ? new mqtt.MqttClient(open, options) : mqtt.connect(options);
}
export function askAsComputer({ group, op, message, requestId = `${group}-${randomUUID()}` }, options = {}) {
    return ask({ base: (id) => `asyx/agents/clients/${id}`, command: `cmd/${group}/${op}`, type: `${group}_${op}`, refused: 'agents_off', message, requestId }, options);
}
export function askOnIdentityTopic({ op, message = {}, requestId = `identity-${randomUUID()}` }, options = {}) {
    return ask({ base: (id) => `asyx/tunnel/clients/${id}`, command: `cmd/identity/${op}`, type: `identity_${op}`, refused: 'no_answer', message, requestId }, options);
}
async function ask({ base, command, type, refused, message, requestId }, { credentials = computerCredentials, connect = mqttConnect, timeoutMs = 30_000 } = {}) {
    const me = credentials();
    const own = base(me.id);
    const open = connectionMaker(me);
    const client = await connect({
        protocol: 'mqtts', host: me.endpoint, servername: me.endpoint, port: 443, ALPNProtocols: ['x-amzn-mqtt-ca'], ...(open ? {} : tlsOptions(me)),
        clientId: `${me.id}_agents_${randomBytes(4).toString('hex')}`,
        clean: true, reconnectPeriod: 0, connectTimeout: 10_000, keepalive: 30,
    }, open);
    let timer;
    try {
        return await new Promise((resolve, reject) => {
            let step = 'connecting';
            let lost = null;
            let reached = false;
            client.stream?.once?.('secureConnect', () => { reached = true; });
            timer = setTimeout(() => reject(failed(step === 'connecting' ? 'unreachable' : 'no_answer')), timeoutMs);
            client.on('error', (e) => { lost = e; if (e?.name === 'KeyError')
                reject(e); if (e?.code === 5 || /alert (bad |unsupported |revoked |expired |unknown )?certificate|certificate (revoked|expired|unknown)/i.test(e?.message || ''))
                reject(failed('not_approved')); });
            client.on('close', () => reject(failed(lost ? 'unreachable' : { connecting: reached ? 'not_approved' : 'unreachable', subscribing: refused }[step] || 'no_answer')));
            client.on('message', (topic, payload) => {
                let body;
                try {
                    body = JSON.parse(payload.toString('utf8'));
                }
                catch {
                    return;
                }
                if (topic === `${own}/evt/ack` && body?.requestId === requestId && body.data && typeof body.data === 'object')
                    resolve(body.data);
            });
            client.on('connect', () => {
                step = 'subscribing';
                client.subscribe(`${own}/evt/ack`, { qos: 1 }, (e, granted) => {
                    if (e || !granted?.length || granted.some((g) => g.qos === 128)) {
                        if (!lost)
                            reject(failed(refused));
                        return;
                    }
                    step = 'asking';
                    client.publish(`${own}/${command}`, JSON.stringify({ type, v: 1, ...message, requestId, instanceId: requestId }), { qos: 1, retain: false });
                });
            });
        });
    }
    finally {
        clearTimeout(timer);
        client.end(true);
    }
}
