import { randomUUID } from 'node:crypto';
export function sendAppCreate(o) {
    return sendIdentityCommand('create', 'app_create', o);
}
export function sendAppStatus(o) {
    return sendIdentityCommand('status', 'app_status', { timeoutMs: 20000, ...o });
}
export function sendAppRotate(o) {
    return sendIdentityCommand('rotate', 'app_rotate', { timeoutMs: 45000, ...o });
}
export function sendAppRotateConfirm(o) {
    return sendIdentityCommand('rotate_confirm', 'app_rotate_confirm', { timeoutMs: 20000, ...o });
}
async function sendIdentityCommand(topicOp, op, o) {
    const { credentials, command, logger, timeoutMs = 45000 } = o;
    const { MqttCore } = await import('@asyx/mqtt-core');
    const { createControlPlaneSession } = await import('../control-plane/session.js');
    const { MqttControlPlaneTransport } = await import('../control-plane/MqttControlPlaneTransport.js');
    const base = credentials.clientId;
    const session = createControlPlaneSession({
        credentials, tunnelType: 'identity', metadata: { op }, logger,
        onRefreshLease: async () => null, trackSubscriptionReady: false, reportOffline: false, verboseRotationLogs: false,
    });
    const mqttClient = session.mqttClient;
    const core = new MqttCore(new MqttControlPlaneTransport(mqttClient), { canPublish: () => true, canSubscribe: () => true });
    const requestId = `ident-${randomUUID()}`;
    let timer;
    try {
        await mqttClient.connect();
        const answer = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('no answer from the service'), { code: 'identity_timeout' })), timeoutMs);
            core.onMessage(async (m) => {
                let p;
                try {
                    p = typeof m.payload === 'string' ? JSON.parse(m.payload) : JSON.parse(Buffer.from(m.payload).toString('utf8'));
                }
                catch {
                    return;
                }
                if (p?.requestId === requestId && p.type === 'identity_ack')
                    resolve(p.data);
            });
        });
        await core.subscribe(`asyx/tunnel/clients/${base}/evt/#`, 0);
        const instanceId = mqttClient.getClientId();
        await core.publish({ topic: `asyx/tunnel/clients/${base}/cmd/identity/${topicOp}`, payload: JSON.stringify({ ...command, requestId, clientId: base, instanceId }), qos: 1, retain: false });
        logger.debug('identity.command.sent', { op, requestId });
        return await answer;
    }
    finally {
        if (timer)
            clearTimeout(timer);
        try {
            await mqttClient.disconnect();
        }
        catch { }
    }
}
