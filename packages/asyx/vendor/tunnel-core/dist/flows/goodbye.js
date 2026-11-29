import { randomUUID } from 'node:crypto';
export async function sayGoodbye(h, timeoutMs = 2000) {
    const leaseId = h?.assignment?.leaseId;
    const clientId = h?.opts?.credentials?.clientId;
    const core = h?.core;
    if (!core || !leaseId || !clientId || typeof core.publish !== 'function')
        return 'skipped';
    const instanceId = (typeof core.getClientId === 'function' ? core.getClientId() : core.clientId) || undefined;
    const payload = JSON.stringify({ type: 'close', requestId: `close-${randomUUID()}`, clientId, instanceId, leaseIds: [leaseId] });
    let timer;
    try {
        const sent = core.publish({ topic: `asyx/tunnel/clients/${clientId}/cmd/open`, payload, qos: 1, retain: false }).then(() => 'sent');
        const late = new Promise((r) => { timer = setTimeout(() => r('timeout'), timeoutMs); });
        return await Promise.race([sent, late]);
    }
    catch {
        return 'error';
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
}
