import { serverNow, steadyNow, clockErrorFor } from '../lib/server-clock.js';
import WebSocket from 'ws';
import crypto from 'node:crypto';
import { sendControlAndWaitAck, dispatchControlFrame, clearAllWaiters } from './ws-control.js';
import { LocalPortSink } from './request-sink.js';
import { HTTPWS_V2_TARGET_CHUNK_BYTES, HTTPWS_V2_MAX_CHUNK_BYTES, HTTP_BODY_CHUNK, RESPONSE_ABORT_CAPABILITY, VISITOR_LEFT_CAPABILITY, PIECES_CAPABILITY, VISITOR_WEBSOCKET_CAPABILITY } from './httpws-constants.js';
import { CLIENT_PING, FrameReader } from './ws-frames.js';
const V2_THRESHOLD_BYTES = 8 * 1024 * 1024;
const SEND_BOUND_BYTES = 1024 * 1024;
const RESPONSE_PAUSE_BYTES = 256 * 1024;
const RESPONSE_RESUME_BYTES = 64 * 1024;
const GATHER_MS = 50;
const TAKEN_REPORT_EVERY_BYTES = 128 * 1024;
const TAKEN_REPORT_AFTER_MS = 100;
const PROGRAM_PING_MS = 30000;
const PROGRAM_CLOSE_WAIT_MS = 30000;
const CONSUMED_REPORTS_CAPABILITY = 'consumed-reports';
const CONSUMED_LIMIT_BYTES = 1024 * 1024;
const CONSUMED_LIMIT_CEILING_BYTES = 8 * 1024 * 1024;
const CONSUMED_RATE_MIN_SPAN_MS = 1000;
const CONSUMED_RATE_WINDOW_MS = 4000;
const CONSUMED_GAP_SAMPLES = 8;
const CONSUMED_IDLE_RESET_MS = 5000;
const RELAY_MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const V1_MAX_FRAME_BYTES = RELAY_MAX_MESSAGE_BYTES - 64 * 1024;
const HELLO_RETRY_MS = 3000;
const HELLO_MAX_ATTEMPTS = 3;
const TUNNEL_DROP_HEADERS = new Set([
    'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
    'te', 'trailers', 'transfer-encoding', 'upgrade',
    'sec-websocket-key', 'sec-websocket-version',
    'forwarded', 'x-forwarded-host'
]);
function headersToObject(headers) {
    const out = {};
    if (Array.isArray(headers)) {
        for (const pair of headers) {
            if (!Array.isArray(pair) || pair.length < 2)
                continue;
            const name = String(pair[0]).toLowerCase();
            const value = pair[1];
            out[name] = Array.isArray(value) ? value.map((part) => String(part)).join(', ') : (value == null ? '' : String(value));
        }
        return out;
    }
    if (headers && typeof headers === 'object') {
        for (const [name, value] of Object.entries(headers)) {
            out[String(name).toLowerCase()] = value;
        }
    }
    return out;
}
function sanitizeLocalRequest(url, headers, bodyBuffer, localPort) {
    if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || /[\r\n]/.test(url)) {
        return { error: 400 };
    }
    const source = headersToObject(headers);
    const out = {};
    for (const [name, value] of Object.entries(source)) {
        if (TUNNEL_DROP_HEADERS.has(name))
            continue;
        if (/[\r\n]/.test(name))
            return { error: 400 };
        const parts = Array.isArray(value) ? value : [value];
        if (parts.some((part) => typeof part === 'string' && /[\r\n]/.test(part))) {
            return { error: 400 };
        }
        out[name] = value;
    }
    const host = out.host == null ? '' : String(out.host);
    if (!host || /[\r\n]/.test(host)) {
        out.host = `localhost:${localPort}`;
    }
    delete out['transfer-encoding'];
    if (bodyBuffer && bodyBuffer.length > 0) {
        out['content-length'] = String(bodyBuffer.length);
    }
    return { path: url, headers: out };
}
export const LOCAL_UNAVAILABLE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>This page isn’t answering right now</title>
<style>:root{color-scheme:light}*{box-sizing:border-box;margin:0}body{min-height:100vh;display:flex;flex-direction:column;background:linear-gradient(90deg,#ffd84a 4.5%,#e8edef 4.5%) fixed;color:#14201c;font:400 18px/1.5 Archivo,"Helvetica Neue",Helvetica,Arial,sans-serif;-webkit-text-size-adjust:100%}a{color:inherit;text-underline-offset:.2em}a:focus-visible{outline:3px solid #14201c;outline-offset:3px;border-radius:3px}header,main{padding:20px calc(7% + 40px) 0 max(56px,9vw)}header{display:flex;justify-content:space-between;align-items:center;gap:20px;font-size:16px;font-weight:500}header a{padding:9px 0;text-decoration:none}header a:hover{text-decoration:underline}.logo{display:flex;align-items:center;gap:10px;font-size:22px;font-weight:700}main{padding-top:clamp(28px,9vh,90px);padding-bottom:60px}h1{max-width:15em;font-size:clamp(36px,4.2vw,66px);line-height:1.04;letter-spacing:-.035em;font-weight:750}p{max-width:31em;margin-top:22px;font-size:clamp(19px,1.45vw,23px);line-height:1.42}p.s{font-size:18px;color:#3f4c47}.b{display:inline-flex;align-items:center;justify-content:center;min-height:56px;margin-top:30px;padding:0 28px;border-radius:6px;background:#14201c;color:#fff;font-size:19px;font-weight:600;text-decoration:none}.b:hover{background:#2c3f38}@media(max-width:820px){body{background:linear-gradient(90deg,#ffd84a 10px,#e8edef 10px) fixed}header,main{padding-left:30px;padding-right:20px}header{padding-top:12px}.b{width:100%}}h1{text-wrap:balance}</style></head>
<body>
<header><a class="logo" href="https://www.asyx.ai/"><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path d="M1 1h12v24H1z" fill="currentColor"/><path d="M13 2h11v22H13" fill="none" stroke="currentColor" stroke-width="2"/></svg>Asyx</a><a href="https://www.asyx.ai/">What is Asyx?</a></header>
<main><h1>This page isn’t answering right now.</h1>
<p>It may be starting up, or switched off. Try again in a moment.</p>
<a class="b" href="">Try again</a>
<p class="s">Is this your page? Your tunnel is open. Check that your app is running on your computer.</p>
</main>
</body></html>
`;
export class HttpTunnel {
    constructor({ relayUrl, jwt, deviceId, requestId, localPort, log, coordinatorCore, coordinatorIngress, isControlPlaneConnected = () => true, waitForControlPlane = () => Promise.resolve(), getLastMqttError = () => null, getForceReconnect = () => null, controlPlaneTimeoutMs = 60000, secGroupSlug = null, instanceId = null, onFatal = null, onNotice = null, onLeaseClosed = null, requestSink = null, }) {
        this.requestSink = requestSink || new LocalPortSink(localPort);
        this.headersTooLong = false;
        this.onFatal = onFatal;
        this.onLeaseClosed = onLeaseClosed;
        this.onNotice = onNotice;
        this.relayUrl = relayUrl;
        this.jwt = jwt;
        this.deviceId = deviceId;
        this.requestId = requestId;
        this.localPort = localPort;
        this.log = log;
        this.ws = null;
        this.secGroupSlug = secGroupSlug;
        this.instanceId = instanceId;
        this.coordinatorCore = coordinatorCore;
        this.coordinatorIngress = coordinatorIngress;
        this.isControlPlaneConnected = isControlPlaneConnected;
        this.waitForControlPlane = waitForControlPlane;
        this.getLastMqttError = getLastMqttError;
        this.getForceReconnect = getForceReconnect;
        this.controlPlaneTimeoutMs = Number(controlPlaneTimeoutMs) || 60000;
        this.heartbeatTimer = null;
        this.lastActivityMs = Date.now();
        this.shouldReconnect = true;
        this.retryCount = 0;
        this.maxRetries = parseInt(process.env.ASYX_TUNNEL_MAX_RETRIES || "60", 10);
        this.reconnectTimer = null;
        this.headers = null;
        this.refreshState = 'idle';
        this.refreshAttempts = 0;
        this.refreshMaxAttempts = parseInt(process.env.ASYX_TUNNEL_REFRESH_MAX_RETRIES || '3', 10);
        this.refreshRetryTimer = null;
        this.refreshDeadline = null;
        this.refreshRetryCount = 0;
        this.refreshRetryMaxDelay = 30000;
        this.refreshTimer = null;
        this.jwtMeta = null;
        this.LEAD_MS = Number(process.env.ASYX_REFRESH_LEAD_MS || 180000);
        this.reauthAckTimeoutMs = Number(process.env.CLI_REAUTH_ACK_TIMEOUT_MS || 3000);
        this.reauthInFlight = null;
        this.httpWsVersion = null;
        this.activeV2Responses = new Map();
        this._requests = new Map();
        this._uploads = new Map();
        this._programSockets = new Set();
        this._offered = new Set();
        this._sendQueues = new Map();
        this._sendTurns = [];
        this.sendBoundBytes = SEND_BOUND_BYTES;
        this.consumedLimitMinBytes = CONSUMED_LIMIT_BYTES;
        this.consumedLimitCeilingBytes = CONSUMED_LIMIT_CEILING_BYTES;
        this._clock = () => performance.now();
        this._resetConsumed();
    }
    _resetConsumed() {
        this._consumedReports = false;
        this._offered = new Set();
        this._answerWindow = 0;
        this._bodySent = 0;
        this._bodyReported = 0;
        this.consumedLimitBytes = this.consumedLimitMinBytes;
        this._sendMarks = [];
        this._minReportDelayMs = Infinity;
        this._reportGapsMs = [];
        this._lastReportAt = null;
        this._ratePoints = [];
        this._consumedHeld = false;
        this._consumedLastActivity = this._clock();
    }
    _consumedIdleCheck() {
        if (!this._consumedReports || this._bodyOutstanding() > 0)
            return;
        if (this._clock() - this._consumedLastActivity < CONSUMED_IDLE_RESET_MS)
            return;
        this._minReportDelayMs = Infinity;
        this._ratePoints = [];
        this._reportGapsMs = [];
        this._lastReportAt = null;
        if (this.consumedLimitBytes !== this.consumedLimitMinBytes) {
            this.consumedLimitBytes = this.consumedLimitMinBytes;
            this.log.debug('consumed_reports.limit', { limitBytes: this.consumedLimitBytes, reason: 'idle' });
        }
    }
    _updateConsumedLimit(total) {
        const now = this._clock();
        this._consumedLastActivity = now;
        let mark = null;
        while (this._sendMarks.length > 0 && this._sendMarks[0].cum <= total)
            mark = this._sendMarks.shift();
        if (mark)
            this._minReportDelayMs = Math.min(this._minReportDelayMs, now - mark.t);
        if (this._lastReportAt !== null) {
            this._reportGapsMs.push(now - this._lastReportAt);
            if (this._reportGapsMs.length > CONSUMED_GAP_SAMPLES)
                this._reportGapsMs.shift();
        }
        this._lastReportAt = now;
        this._ratePoints.push({ t: now, total });
        const held = this._consumedHeld;
        this._consumedHeld = false;
        if (!Number.isFinite(this._minReportDelayMs) || this._reportGapsMs.length === 0)
            return;
        const cycleMs = this._minReportDelayMs + Math.min(...this._reportGapsMs);
        const windowMs = Math.max(CONSUMED_RATE_WINDOW_MS, 4 * cycleMs);
        while (this._ratePoints.length > 2 && this._ratePoints[1].t <= now - windowMs)
            this._ratePoints.shift();
        const first = this._ratePoints[0];
        if (first.t > now - Math.max(CONSUMED_RATE_MIN_SPAN_MS, 2 * cycleMs))
            return;
        const rate = ((total - first.total) * 1000) / (now - first.t);
        const min = this.consumedLimitMinBytes;
        const max = this.consumedLimitCeilingBytes;
        const target = Math.min(max, Math.max(min, (2 * rate * cycleMs) / 1000));
        const limit = this.consumedLimitBytes;
        let next = limit;
        if (target > limit && held)
            next = Math.min(target, 2 * limit);
        else if (target < limit)
            next = Math.max(target, limit - limit / 8);
        next = Math.round(Math.min(max, Math.max(min, next)));
        if (next !== limit) {
            this.consumedLimitBytes = next;
            this.log.debug('consumed_reports.limit', { limitBytes: next, rateBps: Math.round(rate), cycleMs: Math.round(cycleMs) });
        }
    }
    _bodyOutstanding() {
        return Math.max(0, this._bodySent - this._bodyReported);
    }
    _fitsConsumedLimit(body) {
        if (!this._consumedReports || !(body > 0))
            return true;
        const outstanding = this._bodyOutstanding();
        return outstanding === 0 || outstanding + body <= this.consumedLimitBytes;
    }
    _handleConsumed(msg) {
        if (!this._consumedReports)
            return;
        const total = Math.min(Number(msg.bytes), this._bodySent);
        if (!Number.isFinite(total) || total <= this._bodyReported)
            return;
        this._bodyReported = total;
        this._updateConsumedLimit(total);
        this._pumpSends();
    }
    _wsBuffered() {
        const b = this.ws?.bufferedAmount;
        return Number.isFinite(b) ? b : 0;
    }
    _queueResponseFrame(rid, data, { binary = false, last = false, origin = null, body = 0 } = {}) {
        let q = this._sendQueues.get(rid);
        if (!q) {
            q = { frames: [], bytes: 0, origin: null, paused: false, inTurn: false, sent: 0, taken: 0 };
            this._sendQueues.set(rid, q);
        }
        if (origin)
            q.origin = origin;
        const len = typeof data === 'string' ? Buffer.byteLength(data) : data.length;
        q.frames.push({ data, binary, last, len, body });
        q.bytes += len;
        if (!q.inTurn) {
            q.inTurn = true;
            this._sendTurns.push(rid);
        }
        if (!q.paused && q.bytes > RESPONSE_PAUSE_BYTES && q.origin && typeof q.origin.pause === 'function') {
            q.origin.pause();
            q.paused = true;
        }
        this._pumpSends();
    }
    _pumpSends() {
        if (this._pumpTimer) {
            clearTimeout(this._pumpTimer);
            this._pumpTimer = null;
        }
        const ws = this.ws;
        if (!ws || ws.readyState !== WebSocket.OPEN)
            return;
        let waitingForReport = false;
        this._consumedIdleCheck();
        while (this._sendTurns.length > 0 && this._wsBuffered() < this.sendBoundBytes) {
            const rid = this._sendTurns[0];
            const q = this._sendQueues.get(rid);
            if (!q || q.frames.length === 0) {
                this._sendTurns.shift();
                if (q)
                    q.inTurn = false;
                continue;
            }
            if (!this._fitsAnswerWindow(q)) {
                this._sendTurns.shift();
                q.inTurn = false;
                continue;
            }
            if (!this._fitsConsumedLimit(q.frames[0].body)) {
                waitingForReport = true;
                this._consumedHeld = true;
                break;
            }
            this._sendTurns.shift();
            const item = q.frames.shift();
            q.bytes -= item.len;
            try {
                ws.send(item.data, item.binary ? { binary: true } : {}, () => this._pumpSends());
                this._bodySent += item.body;
                if (item.binary)
                    q.sent += item.body;
                if (this._consumedReports && item.body > 0) {
                    const t = this._clock();
                    this._sendMarks.push({ cum: this._bodySent, t });
                    this._consumedLastActivity = t;
                }
            }
            catch (error) {
                this.log.error('Failed to send response frame, aborting response', { requestId: rid, error: error.message });
                this._dropResponse(rid);
                continue;
            }
            if (item.last) {
                this._sendQueues.delete(rid);
                if (q.origin && q.paused)
                    q.origin.resume();
                continue;
            }
            if (q.paused && q.bytes <= RESPONSE_RESUME_BYTES) {
                q.paused = false;
                q.origin.resume();
            }
            if (q.frames.length > 0)
                this._sendTurns.push(rid);
            else
                q.inTurn = false;
        }
        if (this._sendTurns.length > 0 && !waitingForReport) {
            this._pumpTimer = setTimeout(() => this._pumpSends(), 50);
            if (typeof this._pumpTimer.unref === 'function')
                this._pumpTimer.unref();
        }
    }
    _fitsAnswerWindow(q) {
        const { binary, body } = q.frames[0];
        const untaken = q.sent - q.taken;
        return !this._answerWindow || !binary || untaken === 0 || untaken + body <= this._answerWindow;
    }
    _handleTaken({ rid, bytes }) {
        const q = this._sendQueues.get(rid);
        const total = q ? Math.min(Number(bytes), q.sent) : 0;
        if (!q || !(total > q.taken))
            return;
        q.taken = total;
        if (!q.inTurn && q.frames.length > 0) {
            q.inTurn = true;
            this._sendTurns.push(rid);
        }
        this._pumpSends();
    }
    _dropResponse(rid) {
        const q = this._sendQueues.get(rid);
        this._sendQueues.delete(rid);
        this._sendTurns = this._sendTurns.filter((r) => r !== rid);
        if (q?.origin && typeof q.origin.destroy === 'function')
            q.origin.destroy();
    }
    _dropAllResponses() {
        const all = this._offered.has(VISITOR_LEFT_CAPABILITY) ? this._requests : this.activeV2Responses;
        for (const rid of [...all.keys()])
            this._stopRequest(rid);
        for (const rid of [...this._sendQueues.keys()])
            this._dropResponse(rid);
        if (this._pumpTimer) {
            clearTimeout(this._pumpTimer);
            this._pumpTimer = null;
        }
    }
    _stopRequest(rid) {
        const request = this._requests.get(rid);
        this._requests.delete(rid);
        this.activeV2Responses.delete(rid);
        if (request) {
            request.over = true;
            this._forgetUpload(request);
            request.res?.destroy?.();
            request.req?.destroy?.();
        }
        this._dropResponse(rid);
        this._pumpSends();
    }
    _handleRequestStart(msg) {
        const { rid, method, path, headers } = msg;
        const request = this.handleHttpRequest({ rid, m: method, u: path, h: headers }, { inPieces: true });
        if (!request || request.over || !this._requests.has(rid))
            return;
        this._expectPieces(rid, request);
    }
    _expectPieces(rid, request) {
        const upload = { rid, request, key: this._encodeRequestId(rid).toString('hex'), taken: 0, reported: 0, timer: null, pieces: [], writing: false, ended: false };
        request.upload = upload;
        this._uploads.set(upload.key, upload);
    }
    _openProgramSocket(rid, request, res, socket, head) {
        socket.on('error', () => { });
        if (request.over) {
            socket.destroy();
            return;
        }
        this._localReachable();
        socket.setTimeout?.(0);
        socket.setNoDelay?.(true);
        const frames = new FrameReader();
        const said = new FrameReader();
        const pings = setInterval(() => {
            if (frames.between && !frames.closed && !socket.destroyed && socket.writable)
                socket.write(CLIENT_PING);
        }, PROGRAM_PING_MS);
        pings.unref?.();
        let leaving = null;
        request.req = {
            get destroyed() { return socket.destroyed; },
            write: (piece, taken) => { frames.read(piece); return socket.write(piece, taken); },
            end: () => socket.end(),
            destroy: () => socket.destroy()
        };
        request.visitorLeft = () => { leaving = setTimeout(() => this._stopRequest(rid), PROGRAM_CLOSE_WAIT_MS); leaving.unref?.(); };
        this._programSockets.add(rid);
        this._expectPieces(rid, request);
        const headers = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2)
            headers.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
        this._queueResponseFrame(rid, JSON.stringify({ type: 'http_upgrade_accept', rid, headers }), { origin: socket });
        const requestIdBuffer = this._encodeRequestId(rid);
        const pass = (bytes) => {
            if (request.over)
                return;
            this.lastActivityMs = Date.now();
            said.read(bytes);
            for (const piece of this._chunkPayload(bytes)) {
                this._queueResponseFrame(rid, Buffer.concat([Buffer.from([HTTP_BODY_CHUNK]), requestIdBuffer, piece]), { binary: true, body: piece.length });
            }
        };
        if (head.length > 0)
            pass(head);
        socket.on('data', pass);
        let ended = false;
        const end = () => {
            ended = true;
            if (request.over)
                return;
            this._queueResponseFrame(rid, JSON.stringify({ type: 'http_response_end', rid }), { last: true });
            request.over = true;
            this._requests.delete(rid);
            this._forgetUpload(request);
            socket.end();
        };
        socket.on('end', end);
        socket.on('close', () => {
            if (!ended && said.closed && said.between)
                end();
            clearInterval(pings);
            clearTimeout(leaving);
            this._programSockets.delete(rid);
            if (!ended)
                this._answerBrokeOff(rid, request);
        });
    }
    _handleRequestPiece(frame) {
        const upload = this._uploads.get(frame.toString('hex', 1, 9));
        if (!upload)
            return;
        upload.pieces.push(frame.subarray(9));
        this._writeToProgram(upload);
    }
    _handleRequestEnd(rid) {
        const upload = this._requests.get(rid)?.upload;
        if (!upload)
            return;
        upload.ended = true;
        upload.request.visitorLeft?.();
        this._writeToProgram(upload);
    }
    _writeToProgram(upload) {
        const { req, over } = upload.request;
        if (upload.writing || over)
            return;
        if (upload.pieces.length === 0) {
            if (upload.ended && this._uploads.delete(upload.key))
                req.end();
            return;
        }
        const piece = upload.pieces.shift();
        upload.writing = true;
        const taken = () => {
            this._noteTaken(upload, piece.length);
            setImmediate(() => { upload.writing = false; this._writeToProgram(upload); });
        };
        if (req.destroyed)
            taken();
        else
            req.write(piece, taken);
    }
    _noteTaken(upload, bytes) {
        if (upload.request.over)
            return;
        upload.taken += bytes;
        const report = () => {
            clearTimeout(upload.timer);
            upload.timer = null;
            if (upload.request.over || this.ws?.readyState !== WebSocket.OPEN)
                return;
            upload.reported = upload.taken;
            this.ws.send(JSON.stringify({ type: 'taken', rid: upload.rid, bytes: upload.taken }));
        };
        if (upload.taken - upload.reported >= TAKEN_REPORT_EVERY_BYTES)
            report();
        else if (!upload.timer)
            upload.timer = setTimeout(report, TAKEN_REPORT_AFTER_MS);
    }
    _forgetUpload({ upload }) {
        if (!upload)
            return false;
        clearTimeout(upload.timer);
        upload.pieces.length = 0;
        return this._uploads.delete(upload.key);
    }
    _answerBrokeOff(rid, request) {
        if (request.over)
            return;
        if (!this._offered.has(RESPONSE_ABORT_CAPABILITY)) {
            this._requests.delete(rid);
            return;
        }
        this.log.warn('local_service.answer_broke_off', { requestId: rid });
        this._stopRequest(rid);
        if (this.ws?.readyState === WebSocket.OPEN)
            this.ws.send(JSON.stringify({ type: 'http_response_abort', rid, reason: 'upstream_error' }));
    }
    _decodeJwtExp(token) {
        try {
            if (!token || typeof token !== 'string') {
                return null;
            }
            const parts = token.split('.');
            if (parts.length !== 3) {
                return null;
            }
            const payload = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
            const parsed = JSON.parse(payload);
            if (!parsed.exp || typeof parsed.exp !== 'number') {
                return null;
            }
            const expMs = parsed.exp * 1000;
            const nowMs = serverNow();
            const issuedAtMs = parsed.iat ? parsed.iat * 1000 : null;
            const skewMs = expMs - nowMs;
            return { expMs, issuedAtMs, skewMs };
        }
        catch (err) {
            return null;
        }
    }
    _extractJti(token) {
        try {
            if (!token || typeof token !== 'string') {
                return null;
            }
            const parts = token.split('.');
            if (parts.length !== 3) {
                return null;
            }
            const payload = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
            const parsed = JSON.parse(payload);
            return parsed.jti || null;
        }
        catch (err) {
            return null;
        }
    }
    scheduleRefresh(token, context = 'unknown') {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        const decoded = this._decodeJwtExp(token);
        if (!decoded) {
            this.log.warn('jwt.refresh.schedule.invalid_token', { context });
            return;
        }
        const { expMs, issuedAtMs, skewMs } = decoded;
        const nowMs = serverNow();
        const ttlMs = expMs - (issuedAtMs ?? expMs - this.LEAD_MS);
        if (ttlMs <= this.LEAD_MS) {
            const adjusted = Math.max(30000, Math.floor(ttlMs / 4));
            if (adjusted !== this.LEAD_MS) {
                this.log.warn('jwt.refresh.lead_adjusted', { context, originalLeadMs: this.LEAD_MS, adjustedLeadMs: adjusted, ttlMs });
                this.LEAD_MS = adjusted;
            }
        }
        if (skewMs < this.LEAD_MS) {
            this.log.warn('jwt.refresh.schedule.skew_warning', {
                expEpochMs: expMs,
                leadMs: this.LEAD_MS,
                skewMs,
                context
            });
        }
        const refreshAt = Math.min(expMs - this.LEAD_MS, issuedAtMs ? Math.max(issuedAtMs + 1000, expMs - this.LEAD_MS) : expMs - this.LEAD_MS, expMs - 30000);
        this.jwtMeta = { token, expMs };
        if (nowMs >= refreshAt) {
            this.log.info('jwt.refresh.schedule.immediate', {
                expEpochMs: expMs,
                leadMs: this.LEAD_MS,
                refreshAtEpochMs: refreshAt,
                skewMs,
                context
            });
            this.attemptJwtRefresh().catch(err => {
                this.log.error('jwt.refresh.immediate.failure', { error: err.message });
            });
            return;
        }
        const delayMs = refreshAt - nowMs;
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            this.log.info('jwt.refresh.schedule.trigger', {
                expEpochMs: expMs,
                leadMs: this.LEAD_MS,
                context: 'timer'
            });
            this.attemptJwtRefresh().catch(err => {
                this.log.error('jwt.refresh.scheduled.failure', { error: err.message });
            });
        }, delayMs);
        this.log.info('jwt.refresh.schedule', {
            expEpochMs: expMs,
            leadMs: this.LEAD_MS,
            refreshAtEpochMs: refreshAt,
            skewMs,
            context
        });
    }
    async reauthInBand(newJwt, prevJti, trigger = 'timer') {
        if (this.reauthInFlight) {
            return this.reauthInFlight;
        }
        const { getAssignment } = await import('../state/assignment.js');
        const assignment = getAssignment(this.instanceId);
        if (!assignment || !assignment.leaseId) {
            this.log.warn('jwt.reauth.error', { code: 'no_assignment', instanceId: this.instanceId });
            return false;
        }
        const decoded = this._decodeJwtExp(newJwt);
        const leadSeconds = decoded ? Math.floor((decoded.expMs - serverNow()) / 1000) : undefined;
        const payload = JSON.stringify({
            op: 'reauth',
            leaseId: assignment.leaseId,
            jwt: newJwt,
            prev: { jti: prevJti || null }
        });
        this.log.info('jwt.reauth.scheduled', {
            leadSeconds,
            trigger,
            leaseId: assignment.leaseId
        });
        const reauthPromise = (async () => {
            try {
                const ack = await sendControlAndWaitAck(this.ws, payload, 'reauth_ack', this.reauthAckTimeoutMs);
                if (ack?.status === 'ok') {
                    this.jwt = newJwt;
                    const expMs = ack.active?.exp ? ack.active.exp * 1000 : (decoded?.expMs || null);
                    this.jwtMeta = { token: newJwt, expMs };
                    this.headers = {
                        'Authorization': `Bearer ${this.jwt}`,
                        'X-Asyx-DeviceId': this.deviceId,
                        'X-Asyx-RequestId': assignment.requestId
                    };
                    this.scheduleRefresh(this.jwt, 'reauth_success');
                    const ackLeadSeconds = ack.active?.exp
                        ? Math.floor((ack.active.exp * 1000 - serverNow()) / 1000)
                        : leadSeconds;
                    this.log.info('jwt.reauth.ok', {
                        leadSeconds: ackLeadSeconds,
                        exp: ack.active?.exp,
                        relayId: assignment.relayId
                    });
                    return true;
                }
                const errorCode = ack?.error || 'timeout';
                this.log.warn('jwt.reauth.error', {
                    code: errorCode,
                    retryCount: this.refreshAttempts
                });
                return false;
            }
            catch (error) {
                this.log.warn('jwt.reauth.error', {
                    code: 'exception',
                    error: error.message,
                    retryCount: this.refreshAttempts
                });
                return false;
            }
            finally {
                if (this.reauthInFlight === reauthPromise) {
                    this.reauthInFlight = null;
                }
            }
        })();
        this.reauthInFlight = reauthPromise;
        return reauthPromise;
    }
    _checkRefreshLeadWindow() {
        if (!this.jwtMeta || !this.jwtMeta.expMs) {
            return false;
        }
        const nowMs = serverNow();
        const { expMs } = this.jwtMeta;
        if (nowMs + this.LEAD_MS >= expMs) {
            this.log.info('jwt.refresh.schedule.immediate', {
                expEpochMs: expMs,
                leadMs: this.LEAD_MS,
                refreshAtEpochMs: expMs - this.LEAD_MS,
                skewMs: expMs - nowMs,
                context: 'reconnect_lead_window'
            });
            this.attemptJwtRefresh().catch(err => {
                this.log.error('jwt.refresh.reconnect.failure', { error: err.message });
            });
            return true;
        }
        return false;
    }
    async _ensureControlPlane(reason, forceWait = false) {
        if (!forceWait && this.isControlPlaneConnected())
            return true;
        const mqttReason = this.isControlPlaneConnected() ? 'connected' : 'offline';
        this.log.warn({ reason, mqttReason }, "Control-plane offline, waiting for reconnect");
        try {
            await this.waitForControlPlane();
            const lastMqttError = this.getLastMqttError ? this.getLastMqttError() : null;
            const sessionClientId = lastMqttError?.clientId || 'unknown';
            this.log.info({ reason, sessionClientId }, "Control-plane reconnected");
            return true;
        }
        catch (err) {
            const lastMqttError = this.getLastMqttError ? this.getLastMqttError() : null;
            const mqttReasonCode = lastMqttError?.code;
            const mqttReason = lastMqttError?.reason || this._extractMqttReasonFromError(lastMqttError);
            let mqttErrorReason = 'unknown';
            if (err.name === 'WaitForConnectError') {
                mqttErrorReason = err.reason || 'timeout';
                if (mqttErrorReason === 'timeout' && this.getForceReconnect) {
                    const forceReconnect = this.getForceReconnect();
                    if (forceReconnect) {
                        this.log.info('mqtt.transport.force_reconnect.attempt', { reason, attempt: 1 });
                        try {
                            await forceReconnect();
                            const maxRetries = 3;
                            const retryDelayMs = 5000;
                            for (let attempt = 1; attempt <= maxRetries; attempt++) {
                                try {
                                    await new Promise(resolve => setTimeout(resolve, retryDelayMs));
                                    await this.waitForControlPlane();
                                    this.log.info('mqtt.transport.force_reconnect.success', { reason, attempt });
                                    this.log.info({ reason }, "Control-plane reconnected after force reconnect");
                                    return true;
                                }
                                catch (retryErr) {
                                    if (attempt < maxRetries) {
                                        this.log.warn('mqtt.transport.force_reconnect.retry', { reason, attempt: attempt + 1, error: retryErr.message });
                                    }
                                    else {
                                        this.log.warn('mqtt.transport.force_reconnect.exhausted', { reason, attempts: maxRetries });
                                    }
                                }
                            }
                        }
                        catch (forceErr) {
                            this.log.warn('mqtt.transport.force_reconnect.failed', { reason, error: forceErr.message });
                        }
                    }
                }
                this.log.warn('mqtt.transport.wait_for_connect.failed', {
                    reason,
                    mqttReason: mqttErrorReason,
                    mqttErrorCode: mqttReasonCode,
                    mqttErrorReason: mqttReason,
                    mqttEvent: lastMqttError?.event,
                    error: err.message
                });
                this._notice('control_plane_offline', { reason: mqttErrorReason, mqttReason });
                return false;
            }
            if (err.message === "control_plane_timeout") {
                this.log.warn('mqtt.transport.wait_for_connect.timeout', {
                    reason,
                    mqttErrorCode: mqttReasonCode,
                    mqttErrorReason: mqttReason,
                    mqttEvent: lastMqttError?.event
                });
                this._notice('control_plane_timeout', { mqttReason });
                return false;
            }
            throw err;
        }
    }
    _extractMqttReasonFromError(mqttError) {
        if (!mqttError)
            return 'unknown';
        if (mqttError.reason)
            return mqttError.reason;
        if (mqttError.code) {
            const codeNum = typeof mqttError.code === 'string' ? parseInt(mqttError.code, 10) : mqttError.code;
            const reasonMap = {
                4: 'bad_username_password',
                5: 'identifier_in_use',
                6: 'server_unavailable',
                7: 'bad_username_password',
                8: 'not_authorized'
            };
            return reasonMap[codeNum] || `code_${codeNum}`;
        }
        return 'unknown';
    }
    _fatal(code, details = {}) {
        if (this.onFatal) {
            this.onFatal(code, details);
            return undefined;
        }
        throw new Error(`http tunnel ended: ${code}`);
    }
    _notice(code, details = {}) {
        if (this.onNotice)
            this.onNotice(code, details);
    }
    _localUnreachable(err) {
        if (this.localServiceDown) {
            this.log.debug({ port: this.localPort, code: err?.code }, 'local_service.still_unreachable');
            return;
        }
        this.localServiceDown = true;
        this.log.warn({ port: this.localPort, code: err?.code }, 'local_service.unreachable');
        this._notice('local_service_unreachable', { port: this.localPort, errorCode: err?.code || null });
    }
    _localAnswerFailed(err) {
        if (err?.code !== 'HPE_HEADER_OVERFLOW') {
            this._localUnreachable(err);
            return;
        }
        this._localReachable();
        if (this.headersTooLong)
            return;
        this.headersTooLong = true;
        this.log.warn({ port: this.localPort, code: err.code }, 'local_service.answer_headers_too_long');
        this._notice('local_answer_headers_too_long', { port: this.localPort });
    }
    _localReachable() {
        if (!this.localServiceDown)
            return;
        this.localServiceDown = false;
        this.log.info({ port: this.localPort }, 'local_service.back');
        this._notice('local_service_back', { port: this.localPort });
    }
    sendLocalUnavailable(requestId) {
        const responseData = {
            t: 'http_response',
            rid: requestId,
            s: 502,
            h: [['content-type', 'text/html; charset=utf-8'], ['cache-control', 'no-store']],
            b: Buffer.from(LOCAL_UNAVAILABLE_PAGE, 'utf8').toString('base64')
        };
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(responseData));
            this._bodySent += Buffer.byteLength(LOCAL_UNAVAILABLE_PAGE, 'utf8');
        }
    }
    async open() {
        return new Promise((resolve, reject) => { this._rejectOpen = reject; this._attemptConnect().then(resolve, reject); });
    }
    async _attemptConnect() {
        return new Promise((resolve, reject) => {
            if (!this.headers) {
                this.headers = {
                    'Authorization': `Bearer ${this.jwt}`,
                    'X-Asyx-DeviceId': this.deviceId,
                    'X-Asyx-RequestId': this.requestId
                };
            }
            if (this.ws) {
                const old = this.ws;
                old.removeAllListeners();
                old.on('error', () => { });
                try {
                    if (old.readyState === WebSocket.OPEN || old.readyState === WebSocket.CONNECTING)
                        old.terminate?.();
                }
                catch (_) { }
                this.ws = null;
                for (const rid of [...this._programSockets])
                    this._stopRequest(rid);
            }
            this._renewalMustReconnect = false;
            this._wsAuth = this.headers.Authorization;
            this._wsUrl = this.relayUrl;
            this.ws = new WebSocket(this.relayUrl, {
                headers: this.headers,
                rejectUnauthorized: true
            });
            this.ws.on('open', () => {
                this._opened = true;
                this._clockError = null;
                this.log.info({ relayUrl: this.relayUrl, localPort: this.localPort }, 'Tunnel WS open - proxy mode active');
                this.retryCount = 0;
                for (const notify of (this._openWaiters || []).splice(0))
                    notify();
                this.httpWsVersion = null;
                this._resetConsumed();
                this._helloAttempts = 0;
                this._sendHello();
                this._checkRefreshLeadWindow();
                this.startHeartbeat();
                resolve();
            });
            this.ws.on('pong', () => { this.lastInboundMs = steadyNow(); });
            this.ws.on('message', (data, isBinary) => {
                this.lastActivityMs = Date.now();
                this.lastInboundMs = steadyNow();
                if (isBinary && data[0] === HTTP_BODY_CHUNK && this._offered.has(PIECES_CAPABILITY)) {
                    this._handleRequestPiece((data));
                    return;
                }
                if (!isBinary) {
                    try {
                        const msg = JSON.parse(data.toString());
                        if (msg.op && typeof msg.op === 'string') {
                            if (dispatchControlFrame(msg)) {
                                return;
                            }
                            this.log.debug('jwt.reauth.unknown_control', { op: msg.op });
                            return;
                        }
                        if (msg.t === 'pong') {
                            this.log.debug('tunnel heartbeat pong received');
                            return;
                        }
                        if (msg.type === 'hello_ack') {
                            this._handleHelloAck(msg);
                            return;
                        }
                        if (msg.type === 'consumed') {
                            this._handleConsumed(msg);
                            return;
                        }
                        if (msg.type === 'http_request_abort') {
                            if (this._offered.has(VISITOR_LEFT_CAPABILITY))
                                this._stopRequest(msg.rid);
                            return;
                        }
                        if (this._offered.has(PIECES_CAPABILITY)) {
                            if (msg.type === 'http_request_start') {
                                this._handleRequestStart(msg);
                                return;
                            }
                            if (msg.type === 'http_request_end') {
                                this._handleRequestEnd(msg.rid);
                                return;
                            }
                            if (msg.type === 'taken') {
                                this._handleTaken(msg);
                                return;
                            }
                        }
                        if (msg.type === 'http_upgrade_start' && this._offered.has(VISITOR_WEBSOCKET_CAPABILITY)) {
                            this.handleHttpRequest({ rid: msg.rid, m: 'GET', u: msg.path, h: msg.headers }, { upgrade: { key: msg.key, version: msg.version } });
                            return;
                        }
                        if (msg.type === 'ping') {
                            this.ws.send(JSON.stringify({ type: 'pong' }));
                            return;
                        }
                        if (msg.type === 'http_request' || msg.t === 'http_request') {
                            this.handleHttpRequest(msg);
                            return;
                        }
                    }
                    catch (_) { }
                }
                const dataStr = data.toString();
                if (dataStr.startsWith('GET ') || dataStr.startsWith('POST ') || dataStr.startsWith('PUT ') ||
                    dataStr.startsWith('DELETE ') || dataStr.startsWith('PATCH ') || dataStr.startsWith('HEAD ') ||
                    dataStr.startsWith('OPTIONS ')) {
                    this.handleHttpRequestBuffer(Buffer.from((data)));
                }
                else {
                    this.log.debug('Ignoring binary message (likely HTTP response)');
                }
            });
            this.ws.on('close', (code, reason) => {
                this._dropAllResponses();
                const reasonStr = reason?.toString() || '';
                const isNormalClose = code === 1000 && (reasonStr === 'closing' || reasonStr === '');
                if (isNormalClose) {
                    this.log.debug({ code, reason: reasonStr }, 'Tunnel WS closed');
                }
                else {
                    this.log[this._clockError ? 'debug' : 'warn']({ code, reason: reasonStr }, 'Tunnel WS closed');
                }
                this.stopHeartbeat();
                clearAllWaiters();
                this.reauthInFlight = null;
                if (code === 4000 && reasonStr === 'lease_closed' && this.onLeaseClosed && this.shouldReconnect) {
                    this.onLeaseClosed().then((ok) => {
                        if (!ok)
                            this._fatal('lease_closed_reopen_refused');
                    }).catch(() => this._fatal('lease_closed_reopen_refused'));
                    return;
                }
                this.scheduleReconnect(code, reason);
            });
            this.ws.on('error', (err) => {
                this._clockError = clockErrorFor(err);
                this.log[this._clockError ? 'debug' : 'error']({ err }, 'Tunnel WS error');
                if (this._clockError && !this._opened) {
                    this.shouldReconnect = false;
                    reject(this._clockError);
                    this._rejectOpen?.(this._clockError);
                    return;
                }
                this.stopHeartbeat();
                this.scheduleReconnect(null, err.message);
            });
        });
    }
    async connectWithRenewedToken(timeoutMs = 30000) {
        if (!this.shouldReconnect)
            return false;
        const auth = this.headers?.Authorization;
        const url = this.relayUrl;
        const current = () => this._wsAuth === auth && this._wsUrl === url;
        const state = this.ws ? this.ws.readyState : WebSocket.CLOSED;
        if (state === WebSocket.OPEN) {
            if (current())
                return true;
            this._attemptConnect().catch(() => { });
        }
        else if (state !== WebSocket.CONNECTING && !this.reconnectTimer) {
            this.scheduleReconnect(null, 'renewal');
        }
        for (;;) {
            const opened = await new Promise((resolve) => {
                const timer = setTimeout(() => { done(false); }, timeoutMs);
                const notify = (v = true) => done(v);
                const done = (v) => { clearTimeout(timer); this._openWaiters = (this._openWaiters || []).filter((w) => w !== notify); resolve(v); };
                (this._openWaiters ||= []).push(notify);
            });
            if (!opened)
                return false;
            if (current())
                return true;
            if (this._wsUrl === url) {
                const ok = await this.reauthInBand(this.jwt, null, 'renewal_after_reconnect').catch(() => false);
                if (ok) {
                    this._wsAuth = auth;
                    return true;
                }
            }
            if (!this.shouldReconnect)
                return false;
            this._attemptConnect().catch(() => { });
        }
    }
    scheduleReconnect(code, reason) {
        if (!this.shouldReconnect) {
            this.log.info('Reconnect disabled, returning');
            return;
        }
        if (this.reconnectTimer) {
            this.log.debug({ code, reason }, 'Reconnect already scheduled');
            return;
        }
        if (this.retryCount >= this.maxRetries) {
            this.log[this._clockError ? 'debug' : 'error']({ retryCount: this.retryCount, maxRetries: this.maxRetries }, "Control-plane reconnect attempts exhausted; please restart the CLI");
            return this._fatal('reconnect_exhausted', this._clockError ? { error: this._clockError } : {});
        }
        const reasonStr = reason?.toString() || '';
        const lower = reasonStr.toLowerCase();
        const isJwtInvalid = code === 1000 && lower.includes('jwt_invalid');
        const isJwtExpired = code === 1008 && lower.includes('ejwt_expired');
        if (isJwtInvalid || isJwtExpired) {
            const triggerReason = isJwtInvalid ? 'jwt_invalid' : 'ejwt_expired';
            this.log.warn('jwt.refresh.trigger', { triggerReason, code, reason: reasonStr });
            this._renewalMustReconnect = true;
            this.attemptJwtRefresh();
            return;
        }
        const baseDelay = Math.min(1000 * Math.pow(2, this.retryCount), 30000);
        const jitter = Math.random() * 0.4 - 0.2;
        const delay = Math.min(30000, Math.max(1000, Math.floor(baseDelay * (1 + jitter))));
        this.retryCount++;
        const isNormalClose = code === 1000 && (reasonStr === 'closing' || reasonStr === '');
        if (isNormalClose) {
            this.log.debug({
                delay,
                retryCount: this.retryCount,
                maxRetries: this.maxRetries,
                code,
                reason: reasonStr
            }, 'Tunnel WS reconnect scheduled');
        }
        else {
            this.log.warn({
                delay,
                retryCount: this.retryCount,
                maxRetries: this.maxRetries,
                code,
                reason: reasonStr
            }, 'Tunnel WS reconnect scheduled');
        }
        this._renewalMustReconnect = false;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.attemptReconnect();
        }, delay);
    }
    async attemptReconnect() {
        try {
            this.log.info({ retryCount: this.retryCount }, 'Attempting to reconnect...');
            await this._attemptConnect();
            this.log.info('Reconnected successfully');
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
        }
        catch (error) {
            this.log[clockErrorFor(error) ? 'debug' : 'error']({ error: error.message, retryCount: this.retryCount }, 'Reconnect attempt failed');
        }
    }
    _scheduleRefreshRetry(reason) {
        if (this.refreshRetryTimer) {
            clearTimeout(this.refreshRetryTimer);
            this.refreshRetryTimer = null;
        }
        if (this.refreshDeadline && serverNow() >= this.refreshDeadline) {
            if (!this.isControlPlaneConnected()) {
                this.log.error('jwt.refresh.expired', {
                    retryCount: this.refreshRetryCount,
                    deadline: this.refreshDeadline,
                    elapsed: serverNow() - (this.refreshDeadline - this.LEAD_MS)
                });
                this.refreshState = 'failed';
                this._notice('jwt_expired_offline');
                return this._fatal('jwt_expired_offline');
            }
            else {
                this.log.info('jwt.refresh.deadline_extended', {
                    retryCount: this.refreshRetryCount,
                    oldDeadline: this.refreshDeadline
                });
                this.refreshDeadline = serverNow() + 90000;
            }
        }
        this.refreshRetryCount += 1;
        const baseDelay = 5000;
        const delayMs = Math.min(baseDelay * Math.pow(2, this.refreshRetryCount - 1), this.refreshRetryMaxDelay);
        this.log.info('jwt.refresh.delay', {
            reason: 'control_plane_offline',
            retryCount: this.refreshRetryCount,
            nextDelayMs: delayMs,
            deadline: this.refreshDeadline ? new Date(this.refreshDeadline).toISOString() : null
        });
        this._notice('quickpass_refresh_delayed', { retry: this.refreshRetryCount });
        this.refreshState = 'retry_scheduled';
        this.refreshRetryTimer = setTimeout(() => {
            this.refreshRetryTimer = null;
            this.attemptJwtRefresh().catch(err => {
                this.log.error('jwt.refresh.retry.failed', { error: err.message, retryCount: this.refreshRetryCount });
            });
        }, delayMs);
    }
    _cancelRefreshRetry() {
        if (this.refreshRetryTimer) {
            clearTimeout(this.refreshRetryTimer);
            this.refreshRetryTimer = null;
        }
        if (this.refreshState === 'retry_scheduled' || this.refreshState === 'waiting_control_plane') {
            this.log.info('jwt.refresh.resumed', { retryCount: this.refreshRetryCount });
            this.refreshState = 'pending';
        }
    }
    async attemptJwtRefresh() {
        try {
            if (this.refreshAttempts >= this.refreshMaxAttempts && this.refreshState !== 'retry_scheduled' && this.refreshState !== 'waiting_control_plane') {
                this.log.error('jwt.refresh.exhausted', { retryCount: this.refreshAttempts });
                this.refreshState = 'failed';
                return this._fatal('refresh_exhausted');
            }
            if (this.refreshState === 'idle' && this.jwtMeta?.expMs) {
                const safetyMargin = 90000;
                this.refreshDeadline = this.jwtMeta.expMs - safetyMargin;
                this.refreshRetryCount = 0;
            }
            this.refreshAttempts += 1;
            this.refreshState = 'pending';
            this.log.info('jwt.refresh.start', { retryCount: this.refreshAttempts });
            const ready = await this._ensureControlPlane("jwt_refresh");
            if (!ready) {
                this.refreshState = 'waiting_control_plane';
                this._scheduleRefreshRetry('control_plane_offline');
                return;
            }
            this._cancelRefreshRetry();
            if (!this.coordinatorCore || !this.coordinatorIngress) {
                this.log.error('jwt.refresh.no_coordinator');
                return this._fatal('refresh_no_coordinator');
            }
            const { getAssignment } = await import('../state/assignment.js');
            const { getOpenFields } = await import('../lib/open-fields.js');
            const currentAssignment = getAssignment(this.instanceId);
            if (!currentAssignment) {
                this.log.error('jwt.refresh.no_current_assignment', { instanceId: this.instanceId });
                return this._fatal('refresh_no_current_assignment');
            }
            const refreshRequestId = `refresh-${crypto.randomUUID()}`;
            const leaseId = currentAssignment.leaseId;
            if (!leaseId) {
                this.log.error('jwt.refresh.no_lease_id');
                return this._fatal('refresh_no_lease_id');
            }
            const openFields = getOpenFields(this.deviceId);
            const refreshPayload = {
                requestId: refreshRequestId,
                refreshOf: leaseId,
                ...(this.instanceId ? { instanceId: this.instanceId } : {}),
                proto: 'http',
                localPort: this.localPort,
                clientId: this.deviceId,
                ...openFields
            };
            if (this.secGroupSlug) {
                refreshPayload.secGroupSlug = this.secGroupSlug;
            }
            const cmdOpenTopic = `asyx/tunnel/clients/${this.deviceId}/cmd/open`;
            const ackPromise = this.coordinatorIngress.registerAwaiter((message) => {
                try {
                    const parsed = message.payload;
                    return parsed && (parsed.type === 'open_ack' || parsed.type === 'open_reject') && parsed.requestId === refreshRequestId;
                }
                catch (e) {
                    return false;
                }
            }, 10000);
            let ackMsg = null;
            try {
                await this.coordinatorCore.publish({
                    topic: cmdOpenTopic,
                    payload: JSON.stringify(refreshPayload),
                    qos: 1,
                    retain: false
                });
                this.log.info('jwt.refresh.request.sent', { refreshRequestId, retryCount: this.refreshAttempts });
                try {
                    ackMsg = await ackPromise;
                }
                catch (timeoutError) {
                    if ((timeoutError?.code === 'LEASE_CLOSED' || timeoutError?.reason === 'lease_closed') && this.onLeaseClosed) {
                        this.log.warn('jwt.refresh.lease_closed', { retryCount: this.refreshAttempts });
                        const ok = await this.onLeaseClosed().catch(() => false);
                        if (!ok)
                            return this._fatal('lease_closed_reopen_refused');
                        return;
                    }
                    this.log.warn('jwt.refresh.timeout', { retryCount: this.refreshAttempts, error: timeoutError.message });
                    await this._fallbackToFreshTunnel();
                    return;
                }
            }
            catch (publishError) {
                this.log.warn('jwt.refresh.publish_failed', { retryCount: this.refreshAttempts, error: publishError.message });
                await this._ensureControlPlane('jwt_refresh_retry', true);
                await this._fallbackToFreshTunnel();
                return;
            }
            const rejected = ackMsg?.payload?.type === 'open_reject' ? ackMsg.payload : null;
            if (rejected) {
                const why = String(rejected.data?.reason || rejected.reason || '').toLowerCase();
                if (why === 'lease_closed' && this.onLeaseClosed) {
                    this.log.warn('jwt.refresh.lease_closed', { retryCount: this.refreshAttempts });
                    const ok = await this.onLeaseClosed().catch(() => false);
                    if (!ok)
                        return this._fatal('lease_closed_reopen_refused');
                    return;
                }
                this.log.error('jwt.refresh.refused', { reason: why });
                return this._fatal('refresh_refused', { reason: why });
            }
            if (await this._refusedRenewal(refreshRequestId))
                return;
            const newAssignment = getAssignment(this.instanceId);
            if (!newAssignment) {
                this.log.error('jwt.refresh.no_new_assignment', { instanceId: this.instanceId });
                return this._fatal('refresh_no_new_assignment');
            }
            const prevJti = this.jwtMeta?.token ? this._extractJti(this.jwtMeta.token) : null;
            const newJwt = newAssignment.jwt;
            if (this.ws && this.ws.readyState === 1) {
                try {
                    const reauthSuccess = await this.reauthInBand(newJwt, prevJti, 'timer');
                    if (reauthSuccess) {
                        this.requestId = newAssignment.requestId;
                        this.relayUrl = newAssignment.relayUrl;
                        this.headers = {
                            'Authorization': `Bearer ${this.jwt}`,
                            'X-Asyx-DeviceId': this.deviceId,
                            'X-Asyx-RequestId': this.requestId
                        };
                        const { recordRefresh } = await import('../state/assignment.js');
                        const deltaMs = recordRefresh(this.instanceId, Date.now());
                        this.log.info('jwt.refresh.delta', { deltaMs });
                        this.log.info('jwt.refresh.success', { retryCount: this.refreshAttempts, leaseId: newAssignment.leaseId, method: 'in_band' });
                        this.refreshState = 'idle';
                        this.refreshAttempts = 0;
                        this.refreshRetryCount = 0;
                        this.refreshDeadline = null;
                        this._cancelRefreshRetry();
                        return;
                    }
                    this.log.info('jwt.reauth.fallback_reconnect', { retryCount: this.refreshAttempts });
                }
                catch (reauthError) {
                    this.log.warn('jwt.reauth.exception', { error: reauthError.message });
                    this.log.info('jwt.reauth.fallback_reconnect', { retryCount: this.refreshAttempts });
                }
            }
            this.jwt = newJwt;
            this.requestId = newAssignment.requestId;
            this.relayUrl = newAssignment.relayUrl;
            this.headers = {
                'Authorization': `Bearer ${this.jwt}`,
                'X-Asyx-DeviceId': this.deviceId,
                'X-Asyx-RequestId': newAssignment.requestId
            };
            const { recordRefresh } = await import('../state/assignment.js');
            const deltaMs = recordRefresh(this.instanceId, Date.now());
            this.log.info('jwt.refresh.delta', { deltaMs });
            this.log.info('jwt.refresh.success', { retryCount: this.refreshAttempts, leaseId: newAssignment.leaseId, method: 'reconnect' });
            this.refreshState = 'idle';
            this.refreshAttempts = 0;
            this.refreshRetryCount = 0;
            this.refreshDeadline = null;
            this._cancelRefreshRetry();
            this.scheduleRefresh(this.jwt, 'refresh_success');
            await this._attemptConnect();
        }
        catch (error) {
            this.log.error('jwt.refresh.failure', { error: error.message, retryCount: this.refreshAttempts });
            this.refreshState = 'failed';
            return this._fatal('refresh_failed');
        }
    }
    async _refusedRenewal(requestId) {
        const { takeRefusedAnswer } = await import('../state/assignment.js');
        const refused = takeRefusedAnswer?.(requestId);
        if (!refused)
            return false;
        this.log.warn('jwt.refresh.relay_address_refused', { requestId, error: refused.message });
        this._notice('relay_address_refused', { message: refused.message });
        this.refreshState = 'idle';
        this.refreshAttempts = 0;
        this.refreshRetryCount = 0;
        this.refreshDeadline = null;
        this._cancelRefreshRetry();
        if (this._renewalMustReconnect)
            this._fatal('relay_address_refused');
        return true;
    }
    async _fallbackToFreshTunnel() {
        this.refreshState = 'fallback';
        const { getAssignment } = await import('../state/assignment.js');
        const currentAssignment = getAssignment(this.instanceId);
        if (!currentAssignment) {
            this.log.error('jwt.refresh.fallback.no_assignment', { error: 'no_current_assignment', instanceId: this.instanceId });
            return this._fatal('refresh_fallback_no_assignment');
        }
        const leaseId = currentAssignment.leaseId;
        const relayId = currentAssignment.relayId;
        if (!leaseId) {
            this.log.error('jwt.refresh.fallback.no_lease_id', { error: 'lease_id_missing' });
            return this._fatal('refresh_fallback_no_lease_id');
        }
        this.log.info('jwt.refresh.fallback.start', { reason: 'refresh_timeout_or_publish_failure', leaseId, relayId });
        let retryCount = 0;
        const maxFallbackRetries = this.refreshMaxAttempts;
        while (retryCount < maxFallbackRetries) {
            try {
                const ready = await this._ensureControlPlane('jwt_refresh_fallback');
                if (!ready) {
                    this.log.warn('jwt.refresh.fallback.control_plane_timeout', { retryCount, leaseId });
                    try {
                        await this.waitForControlPlane();
                        this.log.info('jwt.refresh.fallback.control_plane_recovered', { leaseId });
                    }
                    catch (waitError) {
                        this.log.warn('jwt.refresh.fallback.control_plane_wait_failed', {
                            error: waitError.message,
                            retryCount,
                            leaseId
                        });
                        this._scheduleRefreshRetry('fallback_control_plane_offline');
                        return;
                    }
                }
                const { getOpenFields } = await import('../lib/open-fields.js');
                const openFields = getOpenFields(this.deviceId);
                const refreshRequestId = `refresh-${crypto.randomUUID()}`;
                const refreshPayload = {
                    requestId: refreshRequestId,
                    refreshOf: leaseId,
                    ...(this.instanceId ? { instanceId: this.instanceId } : {}),
                    reconnect: false,
                    proto: 'http',
                    localPort: this.localPort,
                    clientId: this.deviceId,
                    ...openFields
                };
                const cmdOpenTopic = `asyx/tunnel/clients/${this.deviceId}/cmd/open`;
                const ackPromise = this.coordinatorIngress.registerAwaiter((message) => {
                    try {
                        const parsed = message.payload;
                        return parsed && parsed.type === 'open_ack' && parsed.requestId === refreshRequestId;
                    }
                    catch (e) {
                        return false;
                    }
                }, 10000);
                try {
                    await this.coordinatorCore.publish({
                        topic: cmdOpenTopic,
                        payload: JSON.stringify(refreshPayload),
                        qos: 1,
                        retain: false
                    });
                    this.log.info('jwt.refresh.fallback.request.sent', {
                        refreshRequestId,
                        leaseId,
                        relayId,
                        retryCount: retryCount + 1
                    });
                    try {
                        await ackPromise;
                    }
                    catch (timeoutError) {
                        retryCount++;
                        this.log.warn('jwt.refresh.fallback.timeout', {
                            retryCount,
                            leaseId,
                            error: timeoutError.message
                        });
                        if (retryCount >= maxFallbackRetries) {
                            this.log.error('jwt.refresh.fallback.failure', {
                                error: 'ack_timeout_exhausted',
                                retryCount,
                                leaseId
                            });
                            this.refreshState = 'failed';
                            return this._fatal('refresh_fallback_failed');
                        }
                        continue;
                    }
                }
                catch (publishError) {
                    retryCount++;
                    this.log.warn('jwt.refresh.fallback.publish_failed', {
                        retryCount,
                        leaseId,
                        error: publishError.message
                    });
                    if (retryCount >= maxFallbackRetries) {
                        this.log.error('jwt.refresh.fallback.failure', {
                            error: 'publish_failed_exhausted',
                            retryCount,
                            leaseId
                        });
                        this.refreshState = 'failed';
                        return this._fatal('refresh_fallback_failed');
                    }
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    continue;
                }
                if (await this._refusedRenewal(refreshRequestId))
                    return;
                const newAssignment = getAssignment(this.instanceId);
                if (!newAssignment) {
                    retryCount++;
                    this.log.warn('jwt.refresh.fallback.no_new_assignment', { retryCount, leaseId, instanceId: this.instanceId });
                    if (retryCount >= maxFallbackRetries) {
                        this.log.error('jwt.refresh.fallback.failure', {
                            error: 'no_assignment_after_ack',
                            retryCount,
                            leaseId
                        });
                        this.refreshState = 'failed';
                        return this._fatal('refresh_fallback_failed');
                    }
                    continue;
                }
                this.jwt = newAssignment.jwt;
                this.requestId = newAssignment.requestId;
                this.relayUrl = newAssignment.relayUrl;
                this.headers = {
                    'Authorization': `Bearer ${this.jwt}`,
                    'X-Asyx-DeviceId': this.deviceId,
                    'X-Asyx-RequestId': newAssignment.requestId
                };
                const { recordRefresh } = await import('../state/assignment.js');
                const deltaMs = recordRefresh(this.instanceId, Date.now());
                this.log.info('jwt.refresh.delta', { deltaMs });
                this.log.info('jwt.refresh.fallback.success', {
                    leaseId: newAssignment.leaseId || leaseId,
                    relayId: newAssignment.relayId || relayId,
                    deltaMs
                });
                this.refreshState = 'idle';
                this.refreshAttempts = 0;
                this.scheduleRefresh(this.jwt, 'fallback_success');
                await this._attemptConnect();
                return;
            }
            catch (error) {
                retryCount++;
                this.log.warn('jwt.refresh.fallback.retry', {
                    error: error.message,
                    retryCount,
                    leaseId
                });
                if (retryCount >= maxFallbackRetries) {
                    this.log.error('jwt.refresh.fallback.failure', {
                        error: error.message,
                        retryCount,
                        leaseId
                    });
                    this.refreshState = 'failed';
                    return this._fatal('refresh_fallback_failed');
                }
                await new Promise(resolve => setTimeout(resolve, 1000));
            }
        }
    }
    sendTunnelError(requestId, status) {
        const responseData = {
            t: 'http_response',
            rid: requestId,
            s: status,
            h: [['content-type', 'text/plain']],
            b: ''
        };
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(responseData));
        }
    }
    handleHttpRequest(msg, { inPieces = false, upgrade = null } = {}) {
        this.lastActivityMs = Date.now();
        const { t, rid, m, u, h, b } = msg;
        const requestId = rid;
        const method = m;
        const bodyBuffer = b ? Buffer.from(b, 'base64') : null;
        const sanitized = sanitizeLocalRequest(u, h, bodyBuffer, this.localPort);
        if (sanitized.error) {
            this.sendTunnelError(requestId, sanitized.error);
            return;
        }
        const url = sanitized.path;
        const headers = sanitized.headers;
        if (inPieces && headers['content-length'] === undefined)
            headers['transfer-encoding'] = 'chunked';
        if (upgrade) {
            Object.assign(headers, { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': String(upgrade.key) });
            if (upgrade.version !== undefined)
                headers['sec-websocket-version'] = String(upgrade.version);
        }
        const options = { path: url, method, headers };
        let proxyReq;
        let localAnswered = false;
        const request = { req: null, res: null, over: false, upload: null };
        this._requests.set(requestId, request);
        try {
            proxyReq = this.requestSink.request(options, (proxyRes) => {
                if (request.over) {
                    proxyRes.destroy?.();
                    return;
                }
                request.res = proxyRes;
                localAnswered = true;
                this.headersTooLong = false;
                this._localReachable();
                const contentLength = proxyRes.headers['content-length']
                    ? parseInt(proxyRes.headers['content-length'], 10)
                    : null;
                const isChunked = proxyRes.headers['transfer-encoding']?.toLowerCase() === 'chunked';
                const selectedMode = this._selectResponseMode(contentLength, isChunked);
                const useV2 = selectedMode === 'v2' && this._canUseV2();
                if (useV2) {
                    this._handleV2Response(proxyRes, requestId);
                }
                else {
                    this._handleV1Response(proxyRes, requestId);
                }
                let ended = false;
                proxyRes.on('end', () => {
                    ended = true;
                    this._requests.delete(requestId);
                    if (this._forgetUpload(request)) {
                        request.over = true;
                        request.req.destroy();
                    }
                });
                proxyRes.on('close', () => {
                    if (!ended)
                        this._answerBrokeOff(requestId, request);
                });
            });
            request.req = proxyReq;
            if (upgrade)
                proxyReq.on('upgrade', (res, socket, head) => { localAnswered = true; this._openProgramSocket(requestId, request, res, socket, head); });
            proxyReq.on('error', (err) => {
                if (request.over)
                    return;
                if (!localAnswered) {
                    this._requests.delete(requestId);
                    this._forgetUpload(request);
                }
                if (localAnswered && request.upload) {
                    this.log.debug('local_service.closed_during_upload', { requestId, code: err?.code });
                    return;
                }
                if (!localAnswered) {
                    this._localAnswerFailed(err);
                    this.sendLocalUnavailable(requestId);
                }
                else {
                    this.log.error({ err, requestId }, 'Proxy request error');
                }
            });
            if (inPieces)
                return request;
            if (bodyBuffer && bodyBuffer.length > 0) {
                proxyReq.write(bodyBuffer);
            }
            proxyReq.end();
            return request;
        }
        catch (err) {
            this._requests.delete(requestId);
            if (err && (err.code === 'ERR_INVALID_CHAR' || err.code === 'ERR_INVALID_HTTP_TOKEN')) {
                this.sendTunnelError(requestId, 400);
                return;
            }
            this.log.error({ err, requestId }, 'Proxy request error');
            this.sendTunnelError(requestId, 502);
        }
    }
    handleHttpRequestBuffer(buffer) {
        const httpString = buffer.toString();
        const lines = httpString.split('\r\n');
        const [method, rawUrl] = lines[0].split(' ');
        const parsedHeaders = {};
        let bodyStart = 0;
        for (let i = 1; i < lines.length; i++) {
            if (lines[i] === '') {
                bodyStart = i + 1;
                break;
            }
            const [key, value] = lines[i].split(': ');
            if (key) {
                parsedHeaders[key.toLowerCase()] = value;
            }
        }
        const body = lines.slice(bodyStart).join('\r\n');
        const bodyBuffer = Buffer.from(body);
        const sanitized = sanitizeLocalRequest(rawUrl, parsedHeaders, bodyBuffer, this.localPort);
        if (sanitized.error) {
            this.log.warn({ method }, 'Rejected raw tunnel request');
            return;
        }
        const options = { path: sanitized.path, method, headers: sanitized.headers };
        let proxyReq;
        let localAnswered = false;
        try {
            proxyReq = this.requestSink.request(options, (proxyRes) => {
                localAnswered = true;
                this.headersTooLong = false;
                this._localReachable();
                let responseBuffer = Buffer.from(`HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage}\r\n`);
                for (const [key, value] of Object.entries(proxyRes.headers)) {
                    responseBuffer = Buffer.concat([responseBuffer, Buffer.from(`${key}: ${value}\r\n`)]);
                }
                responseBuffer = Buffer.concat([responseBuffer, Buffer.from('\r\n')]);
                proxyRes.on('data', chunk => {
                    responseBuffer = Buffer.concat([responseBuffer, chunk]);
                });
                proxyRes.on('end', () => {
                    this.ws.send(responseBuffer);
                });
            });
            proxyReq.on('error', (err) => {
                if (!localAnswered) {
                    this._localAnswerFailed(err);
                    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                        const page = Buffer.from(LOCAL_UNAVAILABLE_PAGE, 'utf8');
                        this.ws.send(Buffer.concat([Buffer.from(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/html; charset=utf-8\r\ncache-control: no-store\r\ncontent-length: ${page.length}\r\n\r\n`), page]));
                    }
                }
                else {
                    this.log.error({ err }, 'Proxy request error (buffer mode)');
                }
            });
            if (body) {
                proxyReq.write(body);
            }
            proxyReq.end();
        }
        catch (err) {
            if (err && (err.code === 'ERR_INVALID_CHAR' || err.code === 'ERR_INVALID_HTTP_TOKEN')) {
                this.log.warn({ err }, 'Rejected raw tunnel request header');
                return;
            }
            throw err;
        }
    }
    _sendHello() {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.log.warn('Cannot send hello: WebSocket not open');
            return;
        }
        const hello = {
            type: 'hello',
            protocols: {
                httpWs: ['v2']
            },
            capabilities: [CONSUMED_REPORTS_CAPABILITY],
            offers: [RESPONSE_ABORT_CAPABILITY, VISITOR_LEFT_CAPABILITY, PIECES_CAPABILITY, VISITOR_WEBSOCKET_CAPABILITY]
        };
        this.ws.send(JSON.stringify(hello));
        this.log.debug('Hello frame sent', { protocols: hello.protocols });
        this._helloAttempts = (this._helloAttempts || 0) + 1;
        if (this._helloTimer)
            clearTimeout(this._helloTimer);
        if (this._helloAttempts < HELLO_MAX_ATTEMPTS) {
            const ws = this.ws;
            this._helloTimer = setTimeout(() => {
                this._helloTimer = null;
                if (this.httpWsVersion || this.ws !== ws || ws.readyState !== WebSocket.OPEN)
                    return;
                this.log.warn('hello.no_ack.resending', { attempt: this._helloAttempts + 1 });
                this._sendHello();
            }, HELLO_RETRY_MS);
            if (this._helloTimer.unref)
                this._helloTimer.unref();
        }
    }
    _handleHelloAck(helloAck) {
        if (this._helloTimer) {
            clearTimeout(this._helloTimer);
            this._helloTimer = null;
        }
        this.httpWsVersion = helloAck.protocols?.httpWs || null;
        this._consumedReports = Array.isArray(helloAck.capabilities) && helloAck.capabilities.includes(CONSUMED_REPORTS_CAPABILITY);
        this._offered = new Set(Array.isArray(helloAck.offers) ? helloAck.offers : []);
        this._answerWindow = this._offered.has(PIECES_CAPABILITY) ? Number(helloAck.answerWindow) || 0 : 0;
        this.log.info('Hello ack received', { httpWsVersion: this.httpWsVersion });
        if (this._consumedReports)
            this.log.debug('consumed_reports.on', { limitBytes: this.consumedLimitBytes });
        if (this.httpWsVersion !== 'v2') {
            this.log.debug('HTTP-WS v2 not negotiated, will use v1 mode');
        }
    }
    _canUseV2() {
        return this.httpWsVersion === 'v2';
    }
    _encodeRequestId(requestId) {
        const hash = crypto.createHash('sha256').update(requestId).digest();
        const buffer = Buffer.alloc(8);
        hash.copy(buffer, 0, 0, 8);
        return buffer;
    }
    _selectResponseMode(contentLength, isChunked) {
        if (isChunked || contentLength === null || contentLength === undefined) {
            return 'v2';
        }
        if (contentLength >= V2_THRESHOLD_BYTES) {
            return 'v2';
        }
        return 'v1';
    }
    _sendV2Chunk(requestId, payload) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.log.warn('Cannot send v2 chunk: WebSocket not open', { requestId });
            return false;
        }
        const requestIdBuffer = this._encodeRequestId(requestId);
        const frame = Buffer.concat([
            Buffer.from([HTTP_BODY_CHUNK]),
            requestIdBuffer,
            payload
        ]);
        try {
            this.ws.send(frame, { binary: true });
            return true;
        }
        catch (error) {
            this.log.error('Failed to send v2 chunk', { requestId, error: error.message });
            return false;
        }
    }
    _chunkPayload(payload) {
        const chunks = [];
        let offset = 0;
        while (offset < payload.length) {
            const remaining = payload.length - offset;
            const chunkSize = Math.min(HTTPWS_V2_TARGET_CHUNK_BYTES, Math.min(remaining, HTTPWS_V2_MAX_CHUNK_BYTES));
            chunks.push(payload.slice(offset, offset + chunkSize));
            offset += chunkSize;
        }
        return chunks;
    }
    _handleV2Response(proxyRes, requestId) {
        this.activeV2Responses.set(requestId, { mode: 'v2', bufferedBytes: 0 });
        const headerArray = Object.entries(proxyRes.headers).map(([name, value]) => [name, value]);
        const responseStart = {
            type: 'http_response_start',
            rid: requestId,
            status: proxyRes.statusCode,
            headers: headerArray,
            mode: 'stream'
        };
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.log.warn('Cannot send v2 response: WebSocket not open', { requestId });
            this.activeV2Responses.delete(requestId);
            return;
        }
        this._queueResponseFrame(requestId, JSON.stringify(responseStart), { origin: proxyRes });
        let buffer = Buffer.alloc(0);
        let gatherTimer = null;
        const requestIdBuffer = this._encodeRequestId(requestId);
        const request = this._requests.get(requestId);
        const flushBuffer = () => {
            clearTimeout(gatherTimer);
            gatherTimer = null;
            if (buffer.length === 0 || request?.over)
                return;
            const chunks = this._chunkPayload(buffer);
            for (const chunk of chunks) {
                this._queueResponseFrame(requestId, Buffer.concat([Buffer.from([HTTP_BODY_CHUNK]), requestIdBuffer, chunk]), { binary: true, body: chunk.length });
            }
            buffer = Buffer.alloc(0);
        };
        proxyRes.on('data', (chunk) => {
            this.lastActivityMs = Date.now();
            buffer = Buffer.concat([buffer, chunk]);
            if (buffer.length >= HTTPWS_V2_TARGET_CHUNK_BYTES) {
                flushBuffer();
            }
            else if (!gatherTimer && buffer.length > 0) {
                gatherTimer = setTimeout(flushBuffer, GATHER_MS);
            }
        });
        proxyRes.on('end', () => {
            this.lastActivityMs = Date.now();
            flushBuffer();
            const responseEnd = {
                type: 'http_response_end',
                rid: requestId
            };
            this._queueResponseFrame(requestId, JSON.stringify(responseEnd), { last: true });
            this.activeV2Responses.delete(requestId);
        });
        proxyRes.on('close', flushBuffer);
        proxyRes.on('error', (error) => {
            this.log.error('Error in v2 response stream', { requestId, error: error.message });
            this.activeV2Responses.delete(requestId);
        });
    }
    _handleV1Response(proxyRes, requestId) {
        const responseChunks = [];
        let bufferedBytes = 0;
        proxyRes.on('data', (chunk) => {
            responseChunks.push(chunk);
            bufferedBytes += chunk.length;
            if (bufferedBytes >= V2_THRESHOLD_BYTES && this._canUseV2()) {
                this.log.warn('V1 response exceeded 8 MiB threshold, aborting', { requestId, bufferedBytes });
            }
        });
        proxyRes.on('end', () => {
            this.lastActivityMs = Date.now();
            const headerArray = Object.entries(proxyRes.headers).map(([name, value]) => [name, value]);
            const bodyBuffer = Buffer.concat(responseChunks);
            const bodyBase64 = bodyBuffer.length ? bodyBuffer.toString('base64') : '';
            const responseData = {
                t: 'http_response',
                rid: requestId,
                s: proxyRes.statusCode,
                h: headerArray,
                b: bodyBase64
            };
            const frame = JSON.stringify(responseData);
            if (Buffer.byteLength(frame) > V1_MAX_FRAME_BYTES) {
                this.log.error('v1.response.too_large', { requestId, bodyBytes: bodyBuffer.length, frameBytes: Buffer.byteLength(frame), httpWsVersion: this.httpWsVersion });
                this.sendTunnelError(requestId, 502);
                return;
            }
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this._queueResponseFrame(requestId, frame, { last: true, body: bodyBuffer.length });
            }
        });
    }
    close() {
        this.shouldReconnect = false;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        if (this.refreshRetryTimer) {
            clearTimeout(this.refreshRetryTimer);
            this.refreshRetryTimer = null;
        }
        clearAllWaiters();
        this.reauthInFlight = null;
        for (const notify of (this._openWaiters || []).splice(0))
            notify(false);
        this.stopHeartbeat();
        if (this.ws) {
            this.ws.close();
        }
    }
    getHeartbeatInterval() {
        const interval = process.env.ASYX_TUNNEL_HEARTBEAT_SEC || '30';
        const intervalMs = Number(interval) * 1000;
        return !(intervalMs > 0) ? Infinity : intervalMs;
    }
    startHeartbeat() {
        this.stopHeartbeat();
        const interval = this.getHeartbeatInterval();
        if (interval === Infinity) {
            this.log.debug('Heartbeat disabled (ASYX_TUNNEL_HEARTBEAT_SEC <= 0)');
            return;
        }
        this.lastInboundMs = steadyNow();
        this.heartbeatTimer = setInterval(() => {
            this.sendHeartbeat();
        }, interval);
        this.log.debug({ interval }, 'tunnel heartbeat started');
    }
    sendHeartbeat() {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return;
        }
        const interval = this.getHeartbeatInterval();
        const silentMs = steadyNow() - (this.lastInboundMs || 0);
        if (silentMs > 3 * interval) {
            this.log.warn({ silentMs }, 'http.ws.liveness_timeout');
            this.stopHeartbeat();
            this.ws.terminate();
            return;
        }
        try {
            this.ws.ping();
            this.log.debug({ interval }, 'tunnel heartbeat ping sent');
        }
        catch (err) {
            this.log.debug({ err: err?.message }, 'tunnel heartbeat ping failed');
        }
    }
    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
            this.log.debug('tunnel heartbeat stopped');
        }
    }
}
