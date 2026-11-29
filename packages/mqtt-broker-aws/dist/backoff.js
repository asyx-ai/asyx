export function computeBackoff(retryCount, minMs, maxMs, jitterFraction = 0.2) {
    const base = minMs * Math.pow(2, Math.max(0, retryCount - 1));
    const capped = Math.min(base, maxMs);
    const jitter = Math.floor(Math.random() * Math.floor(capped * jitterFraction));
    return Math.min(maxMs, capped + jitter);
}
