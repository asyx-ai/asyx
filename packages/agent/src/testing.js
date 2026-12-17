'use strict';
const { webcrypto } = require('node:crypto');
const REFUSALS = Object.freeze({
    bad_request: 'The request has no valid request id.',
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console.',
    no_onty_plan: 'Agents are not enabled for your account.',
});
const refusal = (error, more = {}) => ({ ok: false, error, message: REFUSALS[error] || error, ...more });
let issuer;
async function certificateFor(csrPem) {
    const x509 = require('@peculiar/x509');
    x509.cryptoProvider.set(webcrypto);
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
    issuer ||= webcrypto.subtle.generateKey(algorithm, false, ['sign', 'verify']);
    const request = new x509.Pkcs10CertificateRequest(csrPem);
    const cert = await x509.X509CertificateGenerator.create({
        subject: request.subject, issuer: 'CN=Stand-in for Asyx', notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 86_400_000),
        publicKey: await request.publicKey.export(algorithm, ['verify'], webcrypto), signingKey: (await issuer).privateKey, signingAlgorithm: algorithm,
    }, webcrypto);
    return { agentId: request.subjectName.getField('CN')[0], certificatePem: `${cert.toString('pem')}\n` };
}
function createStandIn(settings = {}) {
    const asyx = {
        reachable: true, approved: true, agents: true, plan: { name: 'Stand-in', agents: 10 }, answer: null,
        ...settings,
        agentsMade: [], requests: [], connections: 0,
        transport: async (computer) => {
            const { MemoryTransport } = await import('@asyx/mqtt-client');
            const own = `asyx/agents/clients/${computer.id}`;
            const never = () => new Promise(() => { });
            return new (class extends MemoryTransport {
                async connect(options) {
                    asyx.connections += 1;
                    return super.connect(options);
                }
                async admits() { return !asyx.reachable ? 'no answer' : asyx.approved ? 'accepted' : 'refused'; }
                async subscribe(filter, qos) {
                    if (!asyx.agents) {
                        await super.end();
                        return never();
                    }
                    return super.subscribe(filter, qos);
                }
                async publish(packet) {
                    if (!asyx.agents) {
                        await super.end();
                        return never();
                    }
                    const message = JSON.parse(packet.payload);
                    asyx.requests.push({ topic: packet.topic, message });
                    const data = await (asyx.answer || standardAnswer)(message, { topic: packet.topic, standard: () => standardAnswer(message) });
                    if (data)
                        await super.publish({ topic: `${own}/evt/ack`, payload: JSON.stringify({ type: 'identity_ack', v: 1, requestId: message.requestId ?? null, ts: Date.now(), instanceId: message.instanceId, data: { op: 'agent_create', ...data } }) });
                    return undefined;
                }
            })();
            async function standardAnswer(message) {
                if (!asyx.plan)
                    return refusal('no_onty_plan');
                if (!message.requestId)
                    return refusal('bad_request');
                let agent = asyx.agentsMade.find((a) => a.requestId === message.requestId);
                if (!agent) {
                    const limit = asyx.plan.agents;
                    if (limit !== null && asyx.agentsMade.length >= limit)
                        return refusal('agents_limit_reached', { limit, plan: asyx.plan.name, message: `Your Onty plan, ${asyx.plan.name}, allows ${limit} ${limit === 1 ? 'agent' : 'agents'}, and ${limit === 1 ? 'it is' : 'all of them are'} in use.` });
                    agent = { requestId: message.requestId, name: message.name ?? `Agent ${asyx.agentsMade.length + 1}`, computerId: computer.id, ...(await certificateFor(message.csrPem)) };
                    asyx.agentsMade.push(agent);
                }
                const { requestId, ...made } = agent;
                return { ok: true, ...made, endpoint: 'your-endpoint.iot.region.amazonaws.com' };
            }
        },
    };
    return asyx;
}
module.exports = { createStandIn };
