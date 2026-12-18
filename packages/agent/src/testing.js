'use strict';
const { webcrypto } = require('node:crypto');
const REFUSALS = Object.freeze({
    bad_request: 'The request has no valid request id.',
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console.',
    no_onty_plan: "Agents are not enabled for your account: the Onty plan, which includes agents, is coming soon. To ask for it, press Join the waiting list on the Onty card of your console's Overview. Tunnels work without it.",
});
const keptFull = (plan, limit) => (limit === 0 ? `Your Onty plan, ${plan}, does not include agents.` : `Your plan, ${plan}, keeps at most ${limit} ${limit === 1 ? 'agent' : 'agents'}. Remove one in the Asyx console.`);
const activeFull = (plan, limit) => (limit === 0 ? `Your Onty plan, ${plan}, does not include active agents.`
    : limit === 1 ? `The 1 active agent of your plan, ${plan}, is in use. Pause it in the Asyx console.` : `All ${limit} active agents of your plan, ${plan}, are in use. Pause one in the Asyx console.`);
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
        reachable: true, approved: true, agents: true, plan: { name: 'Stand-in', agents: 10 }, answer: null, statusQuestion: true,
        ...settings,
        agentsMade: [], requests: [], connections: 0,
        transport: async (computer) => {
            const { MemoryTransport } = await import('@asyx/mqtt-client');
            const own = `asyx/agents/clients/${computer.id}`;
            const question = `asyx/tunnel/clients/${computer.id}/cmd/identity/agents_status`;
            const ack = `asyx/tunnel/clients/${computer.id}/evt/ack`;
            const never = () => new Promise(() => { });
            return new (class extends MemoryTransport {
                get questionMs() { return 1_000; }
                async connect(options) {
                    asyx.connections += 1;
                    return super.connect(options);
                }
                async admits() { return !asyx.reachable ? 'no answer' : asyx.approved ? 'accepted' : 'refused'; }
                async subscribe(filter, qos) {
                    if (!asyx.agents && filter !== ack) {
                        await super.end();
                        return never();
                    }
                    return super.subscribe(filter, qos);
                }
                async publish(packet) {
                    if (packet.topic === question)
                        return this.identityQuestion(packet);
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
                        return refusal('agents_limit_reached', { limit, plan: asyx.plan.name, message: keptFull(asyx.plan.name, limit) });
                    const active = asyx.plan.active ?? null;
                    if (active !== null && asyx.agentsMade.length >= active)
                        return refusal('active_agents_limit_reached', { limit: active, plan: asyx.plan.name, message: activeFull(asyx.plan.name, active) });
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
module.exports = { createStandIn, NO_PLAN_SENTENCE: REFUSALS.no_onty_plan };
