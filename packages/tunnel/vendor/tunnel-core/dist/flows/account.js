import { randomUUID } from 'node:crypto';
export async function sendAccountCommand(o) {
    const { credentials, command, logger, timeoutMs = 30000 } = o;
    const { MqttCore } = await import('@asyx/mqtt-core');
    const { createControlPlaneSession } = await import('../control-plane/session.js');
    const { MqttControlPlaneTransport } = await import('../control-plane/MqttControlPlaneTransport.js');
    const base = credentials.clientId;
    const session = createControlPlaneSession({
        credentials, tunnelType: 'account', metadata: { op: command.type }, logger,
        onRefreshLease: async () => null, trackSubscriptionReady: false, reportOffline: false, verboseRotationLogs: false,
    });
    const mqttClient = session.mqttClient;
    const core = new MqttCore(new MqttControlPlaneTransport(mqttClient), { canPublish: () => true, canSubscribe: () => true });
    const requestId = `acct-${randomUUID()}`;
    let timer;
    try {
        await mqttClient.connect();
        const answer = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('no answer from the service'), { code: 'account_timeout' })), timeoutMs);
            core.onMessage(async (m) => {
                let p;
                try {
                    p = typeof m.payload === 'string' ? JSON.parse(m.payload) : JSON.parse(Buffer.from(m.payload).toString('utf8'));
                }
                catch {
                    return;
                }
                if (p?.requestId !== requestId)
                    return;
                if (p.type === 'account_ack')
                    resolve(p.data);
                else if (p.type === 'open_reject')
                    resolve({ op: command.type, ok: false, error: String(p.data?.reason || 'refused'), ...(p.data || {}) });
            });
        });
        await core.subscribe(`asyx/tunnel/clients/${base}/evt/#`, 0);
        const instanceId = mqttClient.getClientId();
        await core.publish({ topic: `asyx/tunnel/clients/${base}/cmd/open`, payload: JSON.stringify({ ...command, requestId, clientId: base, instanceId }), qos: 1, retain: false });
        logger.debug('account.command.sent', { op: command.type, requestId });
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
