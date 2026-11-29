const controlWaiters = new Map();
export function dispatchControlFrame(frame) {
    if (!frame || typeof frame !== 'object' || !frame.op) {
        return false;
    }
    const waiters = controlWaiters.get(frame.op);
    if (!waiters || waiters.size === 0) {
        return false;
    }
    const resolvedWaiters = Array.from(waiters);
    controlWaiters.delete(frame.op);
    for (const waiter of resolvedWaiters) {
        clearTimeout(waiter.timer);
        try {
            waiter.resolve(frame);
        }
        catch (err) {
        }
    }
    return true;
}
export function clearAllWaiters() {
    for (const [, waiters] of controlWaiters) {
        for (const waiter of waiters) {
            clearTimeout(waiter.timer);
            try {
                waiter.reject(new Error('WebSocket closed before control frame received'));
            }
            catch {
            }
        }
    }
    controlWaiters.clear();
}
export function sendControlAndWaitAck(ws, payloadJson, expectedOp, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
        if (!ws || ws.readyState !== 1) {
            resolve({ status: 'error', error: 'socket_not_open' });
            return;
        }
        if (!payloadJson || typeof payloadJson !== 'string') {
            resolve({ status: 'error', error: 'invalid_payload' });
            return;
        }
        if (!expectedOp || typeof expectedOp !== 'string') {
            resolve({ status: 'error', error: 'invalid_expected_op' });
            return;
        }
        const timer = setTimeout(() => {
            const waiters = controlWaiters.get(expectedOp);
            if (waiters) {
                waiters.delete(waiter);
                if (waiters.size === 0) {
                    controlWaiters.delete(expectedOp);
                }
            }
            resolve({ status: 'error', error: 'timeout' });
        }, timeoutMs);
        const waiter = {
            resolve: (frame) => {
                clearTimeout(timer);
                resolve(frame);
            },
            reject: (error) => {
                clearTimeout(timer);
                reject(error);
            },
            timer
        };
        if (!controlWaiters.has(expectedOp)) {
            controlWaiters.set(expectedOp, new Set());
        }
        controlWaiters.get(expectedOp).add(waiter);
        try {
            ws.send(payloadJson);
        }
        catch (sendError) {
            const waiters = controlWaiters.get(expectedOp);
            if (waiters) {
                waiters.delete(waiter);
                if (waiters.size === 0) {
                    controlWaiters.delete(expectedOp);
                }
            }
            clearTimeout(timer);
            resolve({ status: 'error', error: 'send_failed', message: sendError.message });
        }
    });
}
