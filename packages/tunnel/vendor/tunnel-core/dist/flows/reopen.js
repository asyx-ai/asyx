export class ReopenLimiter {
    max;
    windowMs;
    times = [];
    constructor(max = 3, windowMs = 10 * 60_000) {
        this.max = max;
        this.windowMs = windowMs;
    }
    allow(now = Date.now()) {
        this.times = this.times.filter((t) => now - t < this.windowMs);
        if (this.times.length >= this.max)
            return false;
        this.times.push(now);
        return true;
    }
}
export function reopenPayload(openPayload, requestId, publicPort) {
    const { replace, ...rest } = openPayload;
    const again = { ...rest, requestId, reopen: true };
    if (publicPort)
        again.opts = { ...(rest.opts || {}), requestedExternalPort: publicPort };
    return again;
}
