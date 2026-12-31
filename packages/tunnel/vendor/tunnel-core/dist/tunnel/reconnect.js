import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
export const DEFAULT_INITIAL_DELAY_MS = 250;
export const DEFAULT_MAX_DELAY_MS = 5000;
export const DEFAULT_MAX_OUTAGE_MS = 15 * 60 * 1000;
export const DEFAULT_MAX_AUTH_FAILURES = 3;
export function reconnectEnabled(env = process.env) {
    return env.ASYX_TUNNEL_RECONNECT !== '0';
}
function envInt(env, name, fallback) {
    const v = parseInt(env[name] ?? '', 10);
    return Number.isFinite(v) && v > 0 ? v : fallback;
}
export function classifyDrop(code, reason) {
    const r = String(reason || '');
    if (code === 4000 && r === 'lease_closed')
        return { fatal: true, reason: 'lease_closed' };
    if (code === 4000 && r === 'lease_reconnected')
        return { fatal: true, reason: 'replaced_by_another_connection' };
    return { fatal: false, reason: `ws_close_${code}` };
}
export function httpStatusOf(err) {
    if (!err)
        return null;
    if (Number.isInteger(err.httpStatus))
        return err.httpStatus;
    const m = /Unexpected server response: (\d{3})/.exec(err.message || '');
    return m ? Number(m[1]) : null;
}
export function classifyFailure(err) {
    const status = httpStatusOf(err);
    if (status === 400)
        return { fatal: true, auth: false, reason: 'bad_request' };
    if (status === 401 || status === 403)
        return { fatal: false, auth: true, reason: `http_${status}` };
    if (err && err.code === 'UDP_RELAY_UNAVAILABLE' && /JWT verification failed/.test(err.message || '')) {
        const cause = err.cause || {};
        const fetchProblem = /JWKS|fetch|timeout|ECONN|ENOTFOUND|EAI_AGAIN|network/i.test(`${cause.code || ''} ${cause.message || ''}`)
            && !/expired|signature|claim/i.test(`${cause.code || ''} ${cause.message || ''}`);
        if (fetchProblem)
            return { fatal: false, auth: false, reason: 'jwks_unavailable' };
        return { fatal: false, auth: true, reason: 'token_verification_failed' };
    }
    return { fatal: false, auth: false, reason: status ? `http_${status}` : (err?.code || 'connect_failed') };
}
export function jwtExp(jwt) {
    try {
        const part = String(jwt).split('.')[1];
        const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        return typeof payload.exp === 'number' ? payload.exp : null;
    }
    catch {
        return null;
    }
}
export class Reconnector {
    constructor({ kind, log, connect, onGiveUp, env = process.env, initialDelayMs = DEFAULT_INITIAL_DELAY_MS, maxDelayMs = envInt(env, 'ASYX_TUNNEL_RECONNECT_MAX_DELAY_MS', DEFAULT_MAX_DELAY_MS), maxOutageMs = envInt(env, 'ASYX_TUNNEL_RECONNECT_MAX_MS', DEFAULT_MAX_OUTAGE_MS), maxAuthFailures = DEFAULT_MAX_AUTH_FAILURES, onAuthFailure = null, now = steadyNow, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), }) {
        this.kind = kind;
        this.log = log;
        this.connect = connect;
        this.onGiveUp = onGiveUp;
        this.initialDelayMs = initialDelayMs;
        this.maxDelayMs = maxDelayMs;
        this.maxOutageMs = maxOutageMs;
        this.maxAuthFailures = maxAuthFailures;
        this.onAuthFailure = onAuthFailure;
        this.now = now;
        this.sleep = sleep;
        this.running = false;
        this.stopped = false;
        this.reconnects = 0;
        this.clockError = null;
    }
    stop() {
        this.stopped = true;
    }
    delayFor(attempt) {
        return Math.min(this.maxDelayMs, this.initialDelayMs * 2 ** attempt);
    }
    async run(dropReason) {
        if (this.running || this.stopped)
            return;
        this.running = true;
        this.clockError = null;
        const started = this.now();
        let authFailures = 0;
        let reassigned = false;
        this.log.warn({ kind: this.kind, reason: dropReason }, `${this.kind}.reconnect.start`);
        try {
            for (let attempt = 0;; attempt++) {
                if (!reassigned)
                    await this.sleep(this.delayFor(attempt));
                reassigned = false;
                if (this.stopped)
                    return;
                const outageMs = this.now() - started;
                if (outageMs > this.maxOutageMs) {
                    this.giveUp('outage_limit', { outageMs, attempts: attempt });
                    return;
                }
                try {
                    await this.connect();
                    this.reconnects += 1;
                    this.log.info({ kind: this.kind, attempts: attempt + 1, outageMs: this.now() - started, reconnects: this.reconnects }, `${this.kind}.reconnect.ok`);
                    return;
                }
                catch (err) {
                    if (this.stopped)
                        return;
                    this.clockError = clockErrorFor(err);
                    const verdict = classifyFailure(err);
                    this.log.warn({ kind: this.kind, attempt: attempt + 1, reason: verdict.reason, error: err?.message }, `${this.kind}.reconnect.attempt_failed`);
                    if (verdict.fatal) {
                        this.giveUp(verdict.reason, { attempts: attempt + 1 });
                        return;
                    }
                    authFailures = verdict.auth ? authFailures + 1 : 0;
                    if (authFailures === 1 && this.onAuthFailure) {
                        let got = false;
                        try {
                            got = await this.onAuthFailure();
                        }
                        catch (e) {
                            this.log.warn({ kind: this.kind, error: e?.message }, `${this.kind}.reconnect.reassign_failed`);
                        }
                        if (got) {
                            this.log.info({ kind: this.kind, attempt: attempt + 1 }, `${this.kind}.reconnect.reassigned`);
                            authFailures = 0;
                            reassigned = true;
                            continue;
                        }
                    }
                    if (authFailures >= this.maxAuthFailures) {
                        this.giveUp(`${verdict.reason}_repeated`, { attempts: attempt + 1 });
                        return;
                    }
                }
            }
        }
        finally {
            this.running = false;
        }
    }
    giveUp(reason, extra = {}) {
        this.log[this.clockError ? 'debug' : 'error']({ kind: this.kind, reason, ...extra }, `${this.kind}.reconnect.gave_up`);
        if (this.clockError)
            this.onGiveUp(reason, this.clockError);
        else
            this.onGiveUp(reason);
    }
}
