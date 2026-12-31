import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
import WebSocket from 'ws';
import { Reconnector, reconnectEnabled, classifyDrop } from './reconnect.js';
import net from 'net';
import crypto from 'node:crypto';
import { sendControlAndWaitAck, dispatchControlFrame, clearAllWaiters } from './ws-control.js';
import { FrameType, FRAME_HEADER_SIZE, encodeFrame, decodeFrame, validateFrame, TcpV1FramingError } from '../tcp-v1/framing.js';
export class TcpTunnel {
    constructor({ relayUrl, jwt, deviceId, requestId, localPort, leaseId, log, coordinatorCore, coordinatorIngress, isControlPlaneConnected = () => true, waitForControlPlane = () => Promise.resolve(), getLastMqttError = () => null, getForceReconnect = () => null, controlPlaneTimeoutMs = 60000, getJwt = null, reassign = null, exit = ((code) => { throw new Error(`tunnel ended (exit code ${code}) with no exit handler`); }), }) {
        this.relayUrl = relayUrl;
        this.jwt = jwt;
        this.getJwt = getJwt;
        this.reassign = reassign;
        this.exit = exit;
        this.deviceId = deviceId;
        this.requestId = requestId;
        this.localPort = localPort;
        this.leaseId = leaseId;
        this.log = log;
        this.ws = null;
        this.coordinatorCore = coordinatorCore;
        this.coordinatorIngress = coordinatorIngress;
        this.isControlPlaneConnected = isControlPlaneConnected;
        this.waitForControlPlane = waitForControlPlane;
        this.getLastMqttError = getLastMqttError;
        this.getForceReconnect = getForceReconnect;
        this.controlPlaneTimeoutMs = Number(controlPlaneTimeoutMs) || 60000;
        this.heartbeatTimer = null;
        this.lastActivityMs = Date.now();
        this.headers = null;
        this.closing = false;
        this.everOpened = false;
        this.lastInboundMs = steadyNow();
        this.reconnectEnabled = reconnectEnabled();
        this.reconnector = new Reconnector({
            onAuthFailure: async () => {
                if (!this.reassign)
                    return false;
                const a = await this.reassign();
                if (!a || !a.jwt)
                    return false;
                this.log.info({ leaseId: a.leaseId, relayUrl: a.relayUrl }, 'tcp.tunnel.reassigned');
                this.jwt = a.jwt;
                if (a.relayUrl)
                    this.relayUrl = a.relayUrl;
                if (a.leaseId)
                    this.leaseId = a.leaseId;
                if (a.relayId)
                    this.relayId = a.relayId;
                return true;
            },
            kind: 'tcp',
            log: this.log,
            connect: () => this._attemptConnect(),
            onGiveUp: (reason, clockError) => {
                this.log.info({ reason }, 'TCP tunnel exiting: relay connection could not be restored');
                this.exit(1, clockError);
            },
        });
        this.activeStreams = new Map();
        this.nextStreamId = 1;
        this.frameBuffer = Buffer.alloc(0);
        this.protocolViolation = false;
        this.idleTimeoutMs = parseInt(process.env.ASYX_TCP_IDLE_TIMEOUT_MS || "900000", 10);
        this.pingIntervalMs = parseInt(process.env.ASYX_TCP_PING_INTERVAL_MS || "30000", 10);
        this.pingTimer = null;
        this.lastPongMs = Date.now();
        this.tcpKeepalive = process.env.ASYX_TCP_KEEPALIVE !== '0';
        this.tcpKeepaliveInitialDelay = parseInt(process.env.ASYX_TCP_KEEPALIVE_INITIAL_DELAY_MS || "60000", 10);
    }
    async open() {
        await this._attemptConnect();
    }
    async _attemptConnect() {
        return new Promise((resolve, reject) => {
            const freshJwt = this.getJwt ? this.getJwt() : null;
            if (freshJwt)
                this.jwt = freshJwt;
            this.headers = {
                'Authorization': `Bearer ${this.jwt}`,
                'X-Asyx-DeviceId': this.deviceId,
                'X-Asyx-RequestId': this.requestId
            };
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
            }
            let wsUrl = this.relayUrl;
            if (this.relayUrl.includes('/tcp')) {
                const urlObj = new URL(this.relayUrl);
                if (this.leaseId && !urlObj.searchParams.has('leaseId')) {
                    urlObj.searchParams.set('leaseId', this.leaseId);
                }
                else if (!this.leaseId) {
                    this.log.error('tcp.ws.missing_leaseId', { relayUrl: this.relayUrl });
                    reject(new Error('Missing leaseId for TCP tunnel'));
                    return;
                }
                urlObj.searchParams.delete('token');
                if (!this.jwt) {
                    this.log.error('tcp.ws.missing_jwt', { relayUrl: this.relayUrl, hasLeaseId: !!this.leaseId });
                    reject(new Error('Missing JWT for TCP tunnel'));
                    return;
                }
                wsUrl = urlObj.toString();
            }
            const wsOptions = {
                headers: this.headers,
                rejectUnauthorized: true,
                protocol: 'tcp-v1'
            };
            const ws = new WebSocket(wsUrl, wsOptions);
            this.ws = ws;
            let opened = false;
            let failure = null;
            ws.on('open', () => {
                opened = true;
                this.everOpened = true;
                this.protocolViolation = false;
                this.frameBuffer = Buffer.alloc(0);
                this.lastInboundMs = steadyNow();
                this.log.info({ relayUrl: this.relayUrl, localPort: this.localPort }, 'Tunnel WS open - TCP proxy mode active');
                this.startPingKeepalive();
                resolve();
            });
            ws.on('message', (data, isBinary) => {
                this.lastActivityMs = Date.now();
                this.lastInboundMs = steadyNow();
                const isActuallyBinary = isBinary || Buffer.isBuffer(data);
                if (isActuallyBinary) {
                    this.handleBinaryFrame(data);
                    return;
                }
                this.log.warn({ size: (data).length, isBinary, isBuffer: Buffer.isBuffer(data) }, 'tcp.text_frame_rejected', {
                    note: 'TCP tunnel only accepts binary tcp-v1 frames; text frames will cause relay to close connection'
                });
            });
            ws.on('close', (code, reason) => {
                const reasonStr = reason?.toString() || '';
                if (!opened) {
                    const err = failure || new Error(`WebSocket closed before open (code ${code})`);
                    err.closeCode = code;
                    this.stopPingKeepalive();
                    if (!this.everOpened) {
                        this.log.info('TCP tunnel exiting due to WebSocket error');
                        this.exit(1, clockErrorFor(failure));
                    }
                    reject(err);
                    return;
                }
                this._onDropped(code, reasonStr);
            });
            ws.on('error', (err) => {
                failure = err;
                this.log[clockErrorFor(err) ? 'debug' : 'error']({ err }, 'Tunnel WS error');
                this.stopPingKeepalive();
            });
        });
    }
    _onDropped(code, reasonStr) {
        const isNormalClose = code === 1000 && (reasonStr === 'closing' || reasonStr === '');
        if (isNormalClose) {
            this.log.debug({ code, reason: reasonStr }, 'Tunnel WS closed');
        }
        else {
            this.log.warn({ code, reason: reasonStr }, 'Tunnel WS closed');
        }
        this.stopPingKeepalive();
        this.closeAllStreams();
        this.frameBuffer = Buffer.alloc(0);
        if (this.closing)
            return;
        const verdict = classifyDrop(code, reasonStr);
        if (this.reconnectEnabled && verdict.fatal && reasonStr === 'lease_closed' && this.reassign) {
            this.log.warn({ code, reason: reasonStr }, 'tcp.tunnel.lease_closed.reassigning');
            this.reconnector.onAuthFailure().then((got) => {
                if (got && !this.closing) {
                    this.reconnector.run('lease_closed_reassigned');
                    return;
                }
                this.log.info({ reason: verdict.reason }, 'TCP tunnel exiting due to WebSocket close');
                this.exit(1);
            }).catch(() => this.exit(1));
            return;
        }
        if (!this.reconnectEnabled || verdict.fatal) {
            this.log.info({ reason: verdict.reason }, 'TCP tunnel exiting due to WebSocket close');
            this.exit(1);
            return;
        }
        this.reconnector.run(verdict.reason);
    }
    handleBinaryFrame(data) {
        this.frameBuffer = Buffer.concat([this.frameBuffer, Buffer.from(data)]);
        while (this.frameBuffer.length >= FRAME_HEADER_SIZE) {
            try {
                const frame = decodeFrame(this.frameBuffer, 0);
                this.frameBuffer = this.frameBuffer.subarray(frame.consumed);
                try {
                    validateFrame(frame);
                }
                catch (err) {
                    if (err instanceof TcpV1FramingError) {
                        this.log.error({
                            error: err.message,
                            code: err.code,
                            frameType: frame.type,
                            streamId: frame.streamId,
                            payloadSize: frame.payload.length
                        }, 'tcp.protocol_violation');
                        this.handleProtocolViolation(err);
                        return;
                    }
                    throw err;
                }
                this.routeFrame(frame);
            }
            catch (err) {
                if (err instanceof TcpV1FramingError) {
                    if (err.code === 'INCOMPLETE_FRAME') {
                        break;
                    }
                    this.log.error({
                        error: err.message,
                        code: err.code
                    }, 'tcp.protocol_violation');
                    this.handleProtocolViolation(err);
                    return;
                }
                this.log.error({ error: err.message }, 'tcp.frame_decode_error');
                this.handleProtocolViolation(new TcpV1FramingError(`Frame decode error: ${err.message}`, 'DECODE_ERROR'));
                return;
            }
        }
    }
    routeFrame(frame) {
        switch (frame.type) {
            case FrameType.STREAM_OPEN:
                this.handleStreamOpen(frame);
                break;
            case FrameType.STREAM_DATA:
                this.handleStreamData(frame);
                break;
            case FrameType.STREAM_CLOSE:
                this.handleStreamClose(frame);
                break;
            case FrameType.STREAM_ERROR:
                this.handleStreamError(frame);
                break;
            case FrameType.PING:
                this.handlePing(frame);
                break;
            case FrameType.PONG:
                this.handlePong(frame);
                break;
            default:
                this.log.error({ frameType: frame.type }, 'tcp.unknown_frame_type');
                this.handleProtocolViolation(new TcpV1FramingError(`Unknown frame type: ${frame.type}`, 'UNKNOWN_FRAME_TYPE'));
        }
    }
    handleProtocolViolation(error) {
        if (this.protocolViolation) {
            return;
        }
        this.protocolViolation = true;
        this.log.error({
            error: error.message,
            code: error.code
        }, 'tcp.protocol_violation_closing_tunnel');
        this.closeAllStreams();
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.close(1003, `Protocol violation: ${error.message}`);
        }
    }
    handleStreamOpen(frame) {
        const streamId = frame.streamId;
        if (this.activeStreams.has(streamId)) {
            this.log.warn({ streamId }, 'tcp.stream.open.duplicate');
            this.closeStream(streamId);
        }
        this.log.info({ streamId, localPort: this.localPort }, 'tcp.stream.open');
        const localSocket = net.createConnection({
            host: '127.0.0.1',
            port: this.localPort,
            keepAlive: this.tcpKeepalive,
            keepAliveInitialDelay: this.tcpKeepaliveInitialDelay
        });
        this.log.debug({ streamId, localPort: this.localPort }, 'tcp.stream.local_connecting');
        const idleTimer = setTimeout(() => {
            this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
            this.closeStream(streamId);
        }, this.idleTimeoutMs);
        const lastActivity = Date.now();
        localSocket.on('connect', () => {
            this.log.debug({ streamId }, 'tcp.stream.local_connected');
            const stream = this.activeStreams.get(streamId);
            if (stream) {
                stream.socketConnected = true;
            }
            if (stream && stream.dataBuffer && stream.dataBuffer.length > 0) {
                this.log.debug({ streamId, bufferedCount: stream.dataBuffer.length }, 'tcp.stream.flushing_buffered_data');
                if (stream.localSocket && !stream.localSocket.destroyed) {
                    const buf = stream.dataBuffer;
                    while (buf.length > 0) {
                        const chunk = buf.shift();
                        const written = stream.localSocket.write(chunk);
                        if (!written) {
                            this.log.warn({ streamId }, 'tcp.stream_data.local_socket_backpressure_on_flush');
                        }
                    }
                }
                stream.dataBuffer = [];
            }
        });
        localSocket.on('data', (data) => {
            const stream = this.activeStreams.get(streamId);
            if (!stream) {
                this.log.debug({ streamId }, 'tcp.stream.local_data.ignored_stream_closed');
                return;
            }
            if (stream.idleTimer) {
                clearTimeout(stream.idleTimer);
                stream.idleTimer = setTimeout(() => {
                    this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
                    this.closeStream(streamId);
                }, this.idleTimeoutMs);
                stream.lastActivity = Date.now();
            }
            if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
                try {
                    const maxChunkSize = 64 * 1024;
                    let offset = 0;
                    while (offset < data.length) {
                        const chunk = data.subarray(offset, Math.min(offset + maxChunkSize, data.length));
                        const frame = encodeFrame({
                            type: FrameType.STREAM_DATA,
                            streamId: streamId,
                            payload: chunk
                        });
                        this.ws.send(frame, { binary: true });
                        offset += chunk.length;
                    }
                }
                catch (err) {
                    if (err instanceof TcpV1FramingError) {
                        this.log.error({ streamId, error: err.message }, 'tcp.frame_encode_error');
                        this.handleProtocolViolation(err);
                    }
                    else {
                        this.log.error({ streamId, error: err.message }, 'tcp.send_error');
                    }
                }
            }
        });
        localSocket.on('error', (err) => {
            this.log.error({ streamId, error: err.message, code: err.code, localPort: this.localPort }, 'tcp.stream.local_error');
            if (err.code === 'ECONNREFUSED') {
                this.log.error({ port: this.localPort }, 'Local TCP service refused connection');
            }
            if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
                try {
                    const errorFrame = encodeFrame({
                        type: FrameType.STREAM_ERROR,
                        streamId: streamId,
                        payload: Buffer.from(`${err.code || 'ERROR'}: ${err.message}`)
                    });
                    this.ws.send(errorFrame, { binary: true });
                }
                catch (frameErr) {
                    this.log.error({ streamId, error: frameErr.message }, 'tcp.frame_encode_error');
                }
            }
            this.closeStream(streamId);
        });
        localSocket.on('close', () => {
            this.log.debug({ streamId }, 'tcp.stream.local_closed');
            if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
                try {
                    const closeFrame = encodeFrame({
                        type: FrameType.STREAM_CLOSE,
                        streamId: streamId,
                        payload: Buffer.alloc(0)
                    });
                    this.ws.send(closeFrame, { binary: true });
                }
                catch (frameErr) {
                    this.log.error({ streamId, error: frameErr.message }, 'tcp.frame_encode_error');
                }
            }
            this.closeStream(streamId);
        });
        this.activeStreams.set(streamId, {
            localSocket,
            idleTimer,
            lastActivity,
            dataBuffer: [],
            socketConnected: false
        });
    }
    handleStreamData(frame) {
        const streamId = frame.streamId;
        if (streamId === 0) {
            this.log.error({ streamId }, 'tcp.stream_data.invalid_stream_id');
            this.handleProtocolViolation(new TcpV1FramingError('STREAM_DATA frame has invalid streamId (0)', 'INVALID_STREAM_ID'));
            return;
        }
        const stream = this.activeStreams.get(streamId);
        if (!stream) {
            this.log.warn({ streamId }, 'tcp.stream_data.unknown_stream');
            return;
        }
        stream.lastActivity = Date.now();
        this.lastActivityMs = Date.now();
        if (stream.idleTimer) {
            clearTimeout(stream.idleTimer);
            stream.idleTimer = setTimeout(() => {
                this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
                this.closeStream(streamId);
            }, this.idleTimeoutMs);
        }
        if (stream.localSocket && !stream.localSocket.destroyed) {
            const isConnected = stream.localSocket.readyState === 'open';
            if (!isConnected) {
                if (stream.dataBuffer) {
                    stream.dataBuffer.push(frame.payload);
                    this.log.debug({
                        streamId,
                        bufferedSize: stream.dataBuffer.length,
                        readyState: stream.localSocket.readyState
                    }, 'tcp.stream_data.buffered_pending_connect');
                }
                else {
                    this.log.warn({ streamId, readyState: stream.localSocket.readyState }, 'tcp.stream_data.local_socket_not_ready');
                }
                return;
            }
            const written = stream.localSocket.write(frame.payload);
            if (!written) {
                this.log.warn({ streamId }, 'tcp.stream_data.local_socket_backpressure');
            }
        }
        else {
            this.log.warn({ streamId }, 'tcp.stream_data.local_socket_unavailable');
        }
    }
    handleStreamClose(frame) {
        const streamId = frame.streamId;
        if (streamId === 0) {
            this.log.error({ streamId }, 'tcp.stream_close.invalid_stream_id');
            this.handleProtocolViolation(new TcpV1FramingError('STREAM_CLOSE frame has invalid streamId (0)', 'INVALID_STREAM_ID'));
            return;
        }
        this.log.debug({ streamId }, 'tcp.stream.relay_closed');
        this.closeStream(streamId);
    }
    handleStreamError(frame) {
        const streamId = frame.streamId;
        const errorMsg = frame.payload.toString('utf8');
        this.log.error({ streamId, error: errorMsg }, 'tcp.stream.relay_error');
        this.closeStream(streamId);
    }
    handlePing(frame) {
        this.lastActivityMs = Date.now();
        if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
            try {
                const pongFrame = encodeFrame({
                    type: FrameType.PONG,
                    streamId: 0,
                    payload: frame.payload
                });
                this.ws.send(pongFrame, { binary: true });
            }
            catch (err) {
                this.log.error({ error: err.message }, 'tcp.pong.encode_error');
            }
        }
    }
    handlePong(frame) {
        this.lastPongMs = Date.now();
        this.lastActivityMs = Date.now();
    }
    handleTcpStream(msg) {
        this.log.warn('tcp.legacy_json_handler_called', {
            note: 'handleTcpStream should not be called with tcp-v1 binary framing - use handleStreamOpen instead'
        });
        const streamId = msg.streamId || msg.sid || crypto.randomUUID();
        const leaseId = msg.leaseId || this.requestId;
        this.log.info({ streamId, leaseId }, 'tcp.stream.open');
        const localSocket = net.createConnection({
            host: '127.0.0.1',
            port: this.localPort,
            keepAlive: this.tcpKeepalive,
            keepAliveInitialDelay: this.tcpKeepaliveInitialDelay
        });
        const idleTimer = setTimeout(() => {
            this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
            this.closeStream(streamId);
        }, this.idleTimeoutMs);
        let lastStreamActivity = Date.now();
        localSocket.on('connect', () => {
            this.log.debug({ streamId }, 'tcp.stream.local_connected');
            this.log.debug({ streamId }, 'tcp.stream.local_connected');
        });
        localSocket.on('data', (data) => {
            lastStreamActivity = Date.now();
            if (idleTimer) {
                clearTimeout(idleTimer);
                const newTimer = setTimeout(() => {
                    this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
                    this.closeStream(streamId);
                }, this.idleTimeoutMs);
                this.activeStreams.set(streamId, {
                    ...this.activeStreams.get(streamId),
                    idleTimer: newTimer
                });
            }
            this.log.warn('tcp.legacy_json_data_send_blocked', {
                streamId,
                note: 'Legacy JSON data send blocked - use binary tcp-v1 STREAM_DATA frames instead'
            });
        });
        localSocket.on('error', (err) => {
            this.log.error({ streamId, error: err.message }, 'tcp.stream.local_error');
            if (err.code === 'ECONNREFUSED') {
                this.log.error({ port: this.localPort }, 'Local TCP service refused connection');
                this.log.warn('tcp.legacy_json_error_send_blocked', {
                    streamId,
                    error: 'ECONNREFUSED',
                    note: 'Legacy JSON error send blocked - use binary tcp-v1 STREAM_ERROR frames instead'
                });
                this.closeStream(streamId);
            }
        });
        localSocket.on('close', () => {
            this.log.debug({ streamId }, 'tcp.stream.local_closed');
            this.log.warn('tcp.legacy_json_close_send_blocked', {
                streamId,
                note: 'Legacy JSON close send blocked - use binary tcp-v1 STREAM_CLOSE frames instead'
            });
            this.closeStream(streamId);
        });
        this.activeStreams.set(streamId, {
            localSocket,
            relayStream: null,
            idleTimer,
            leaseId,
            lastActivity: lastStreamActivity
        });
    }
    handleTcpData(msg) {
        const streamId = msg.streamId || msg.sid;
        if (!streamId) {
            this.log.warn('tcp.data.missing_stream_id');
            return;
        }
        const stream = this.activeStreams.get(streamId);
        if (!stream) {
            this.log.warn({ streamId }, 'tcp.data.unknown_stream');
            return;
        }
        stream.lastActivity = Date.now();
        this.lastActivityMs = Date.now();
        if (stream.idleTimer) {
            clearTimeout(stream.idleTimer);
            const newTimer = setTimeout(() => {
                this.log.warn({ streamId }, 'tcp.stream.idle_timeout');
                this.closeStream(streamId);
            }, this.idleTimeoutMs);
            stream.idleTimer = newTimer;
        }
        try {
            const data = Buffer.from(msg.data, 'base64');
            if (stream.localSocket && !stream.localSocket.destroyed) {
                stream.localSocket.write(data);
            }
        }
        catch (e) {
            this.log.error({ streamId, error: e.message }, 'tcp.data.decode_error');
        }
    }
    startPingKeepalive() {
        this.stopPingKeepalive();
        if (this.pingIntervalMs <= 0) {
            this.log.debug('PING keepalive disabled (ASYX_TCP_PING_INTERVAL_MS <= 0)');
            return;
        }
        this.pingTimer = setInterval(() => {
            this.sendPing();
        }, this.pingIntervalMs);
        this.log.debug({ interval: this.pingIntervalMs }, 'tcp.ping.keepalive.started');
    }
    stopPingKeepalive() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
            this.log.debug('tcp.ping.keepalive.stopped');
        }
    }
    sendPing() {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.protocolViolation) {
            return;
        }
        const silentMs = steadyNow() - this.lastInboundMs;
        if (silentMs > 3 * this.pingIntervalMs) {
            this.log.warn({ silentMs }, 'tcp.ws.liveness_timeout');
            this.ws.terminate();
            return;
        }
        try {
            const pingFrame = encodeFrame({
                type: FrameType.PING,
                streamId: 0,
                payload: Buffer.from(Date.now().toString())
            });
            this.ws.send(pingFrame, { binary: true });
        }
        catch (err) {
            this.log.error({ error: err.message }, 'tcp.ping.encode_error');
        }
    }
    handleTcpClose(msg) {
        const streamId = msg.streamId || msg.sid;
        if (!streamId) {
            this.log.warn('tcp.close.missing_stream_id');
            return;
        }
        this.log.debug({ streamId }, 'tcp.stream.relay_closed');
        this.closeStream(streamId);
    }
    closeStream(streamId) {
        const stream = this.activeStreams.get(streamId);
        if (!stream) {
            return;
        }
        if (stream.idleTimer) {
            clearTimeout(stream.idleTimer);
        }
        if (stream.localSocket && !stream.localSocket.destroyed) {
            stream.localSocket.destroy();
        }
        this.activeStreams.delete(streamId);
        this.log.debug({ streamId }, 'tcp.stream.closed');
    }
    closeAllStreams() {
        const streamIds = Array.from(this.activeStreams.keys());
        for (const streamId of streamIds) {
            this.closeStream(streamId);
        }
    }
    close() {
        this.closing = true;
        this.reconnector.stop();
        this.stopPingKeepalive();
        this.closeAllStreams();
        this.stopPingKeepalive();
        if (this.ws) {
            this.ws.close();
        }
    }
    getHeartbeatInterval() {
        return Infinity;
    }
    startHeartbeat() {
        this.log.debug('Legacy JSON heartbeat disabled for TCP tunnel (use tcp-v1 PING/PONG)');
        return;
    }
    sendHeartbeat() {
        return;
    }
    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }
    async reopenAfterLeaseClosed() {
        if (this.closing || !this.reassign)
            return false;
        let got = false;
        try {
            got = await this.reconnector.onAuthFailure();
        }
        catch {
            got = false;
        }
        if (got && !this.closing) {
            this.reconnector.run('lease_closed_reassigned');
            return true;
        }
        return false;
    }
}
