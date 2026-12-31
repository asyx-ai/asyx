import { randomUUID } from 'node:crypto';
import { steadyNow } from '../lib/server-clock.js';
export const SAME_COMPUTER_WAIT_MS = 15_000;
export const SAME_COMPUTER_STEP_MS = 3_000;
export const WAIT_STEP_MS = 30_000;
export function inUseDelay(details, firstAt, now, waitIfInUse) {
    if (details?.sameComputer === true && now - firstAt < SAME_COMPUTER_WAIT_MS)
        return SAME_COMPUTER_STEP_MS;
    if (waitIfInUse)
        return WAIT_STEP_MS;
    return null;
}
export async function openUntilFree(o) {
    const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = o.now ?? steadyNow;
    let firstAt = 0;
    for (let attempt = 1;; attempt++) {
        const requestId = randomUUID();
        await o.send(requestId);
        try {
            return { assignment: await o.wait(requestId), requestId };
        }
        catch (e) {
            if (e?.code !== 'address_in_use')
                throw e;
            const t = now();
            if (!firstAt)
                firstAt = t;
            const details = (e.details || {});
            const delayMs = inUseDelay(details, firstAt, t, o.waitIfInUse === true);
            if (delayMs === null)
                throw e;
            o.onWaiting?.({ details, delayMs, sameComputer: details.sameComputer === true, attempt });
            await sleep(delayMs);
        }
    }
}
