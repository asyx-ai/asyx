import { uptime } from 'node:os';
import { ClockError } from './clock-error.js';
const LATE_MS = 60_000;
const SLACK_MS = 1000;
const CLOCK_IS_OFF_MS = 60_000;
export function passed(steadyMs, uptimeMs, platform = process.platform) {
    const stopsInSleep = platform === 'linux' || platform === 'android';
    return stopsInSleep && uptimeMs - steadyMs > 2000 ? uptimeMs : steadyMs;
}
function sinceBoot() {
    try {
        return uptime() * 1000;
    }
    catch {
        return 0;
    }
}
const start = { date: Date.now(), steady: performance.now(), uptime: sinceBoot() };
export function steadyNow() {
    return start.date + passed(performance.now() - start.steady, sinceBoot() - start.uptime);
}
const asked = new Map();
let read = null;
export function serverNow() {
    return read ? read.server + (steadyNow() - read.steady) : Date.now();
}
export function clockOffsetMs() {
    return read ? Date.now() - serverNow() : null;
}
export function requestSent(payload) {
    const id = parsed(payload)?.requestId;
    if (typeof id !== 'string' || !id)
        return;
    const now = steadyNow();
    for (const [old, at] of asked)
        if (now - at > LATE_MS)
            asked.delete(old);
    asked.set(id, now);
}
export function messageArrived(payload, { retained = false } = {}) {
    if (retained || asked.size === 0)
        return;
    const answer = parsed(payload);
    const sentAt = asked.get(answer?.requestId);
    if (sentAt === undefined)
        return;
    asked.delete(answer.requestId);
    const steady = steadyNow();
    const took = steady - sentAt;
    if (took > LATE_MS)
        return;
    const server = timeIn(answer);
    if (server === null)
        return;
    const local = Date.now();
    const right = server >= local - took - SLACK_MS && server <= local + SLACK_MS;
    read = { server: right ? local : server, steady };
}
function timeIn(answer) {
    const token = claims(answer.data?.assignment?.assignmentJwt ?? answer.data?.assignment?.jwt ?? answer.data?.jwt);
    const iat = seconds(token?.iat);
    const exp = seconds(token?.exp);
    const ts = typeof answer.ts === 'number' && Number.isFinite(answer.ts) && answer.ts > 0 ? answer.ts : null;
    if (ts !== null && (iat === null || ts >= iat - LATE_MS) && (exp === null || ts < exp))
        return ts;
    return iat;
}
function seconds(v) { return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v * 1000 : null; }
function claims(jwt) {
    if (typeof jwt !== 'string')
        return null;
    try {
        return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    }
    catch {
        return null;
    }
}
function parsed(payload) {
    try {
        const v = JSON.parse(typeof payload === 'string' ? payload : Buffer.from((payload)).toString('utf8'));
        return v && typeof v === 'object' ? v : null;
    }
    catch {
        return null;
    }
}
const CERTIFICATE_OF_KEY_ERROR = { ended: 'CERT_HAS_EXPIRED', not_begun: 'CERT_NOT_YET_VALID' };
export function clockErrorFor(error) {
    if (error instanceof ClockError)
        return error;
    let code = null;
    let e = (error);
    for (let depth = 0; e && depth < 5 && !code; depth++, e = e.cause ?? e.originalError) {
        if (e.code === 'CERT_HAS_EXPIRED' || e.code === 'CERT_NOT_YET_VALID')
            code = e.code;
        else if (e.name === 'KeyError' && Object.hasOwn(CERTIFICATE_OF_KEY_ERROR, e.certificate))
            code = CERTIFICATE_OF_KEY_ERROR[e.certificate];
    }
    if (!code)
        return null;
    const offsetMs = clockOffsetMs();
    if (offsetMs === null)
        return new ClockError(null, { certain: code === 'CERT_NOT_YET_VALID', cause: error });
    const explains = code === 'CERT_HAS_EXPIRED' ? offsetMs >= CLOCK_IS_OFF_MS : offsetMs <= -CLOCK_IS_OFF_MS;
    return explains ? new ClockError(offsetMs, { cause: error }) : null;
}
export function resetServerClockForTests() { read = null; asked.clear(); }
