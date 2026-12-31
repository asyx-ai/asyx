import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
import WebSocket from 'ws';
import { Reconnector, reconnectEnabled, classifyDrop } from './reconnect.js';
import dgram from 'dgram';
import { FrameType, FRAME_HEADER_SIZE, encodeFrame, decodeFrame, validateFrame, UdpV1FramingError } from '../udp-v1/framing.js';
import { verifyAssignmentJWT, isJWKSAvailable } from '../lib/jwt-verifier.js';
export class UdpTunnel {
    static selectDial(targetHost) {
        const host = String(targetHost || '127.0.0.1').trim().toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host.startsWith('127.')) {
            return { family: 'udp4', address: '127.0.0.1' };
        }
        if (host === '::1') {
            return { family: 'udp6', address: '::1' };
        }
        return null;
    }
    constructor({ relayUrl, jwt, deviceId, requestId, localPort = undefined, targetHost, targetPort, leaseId, relayId, log, coordinatorCore, coordinatorIngress, isControlPlaneConnected = () => true, waitForControlPlane = () => Promise.resolve(), getLastMqttError = () => null, getForceReconnect = () => null, controlPlaneTimeoutMs = 60000, getJwt = null, reassign = null, exit = ((code) => { throw new Error(`tunnel ended (exit code ${code}) with no exit handler`); }), }) {
        this.relayUrl = relayUrl;
        this.jwt = jwt;
        this.getJwt = getJwt;
        this.reassign = reassign;
        this.exit = exit;
        this.deviceId = deviceId;
        this.requestId = requestId;
        this.targetHost = targetHost || '127.0.0.1';
        this.targetPort = targetPort || localPort;
        const dial = UdpTunnel.selectDial(this.targetHost);
        this.dialFamily = dial?.family || null;
        this.dialAddress = dial?.address || null;
        this.leaseId = leaseId;
        this.relayId = relayId;
        this.log = log;
        this.ws = null;
        this.coordinatorCore = coordinatorCore;
        this.coordinatorIngress = coordinatorIngress;
        this.isControlPlaneConnected = isControlPlaneConnected;
        this.waitForControlPlane = waitForControlPlane;
        this.getLastMqttError = getLastMqttError;
        this.getForceReconnect = getForceReconnect;
        this.controlPlaneTimeoutMs = Number(controlPlaneTimeoutMs) || 60000;
        this.flowMap = new Map();
        this.socketToFlowId = new WeakMap();
        this.frameBuffer = Buffer.alloc(0);
        this.protocolViolation = false;
        this.idleTimeoutMs = parseInt(process.env.ASYX_UDP_IDLE_TIMEOUT_MS || "900000", 10);
        this.pingIntervalMs = parseInt(process.env.ASYX_UDP_PING_INTERVAL_MS || "30000", 10);
        this.pingTimer = null;
        this.lastPongMs = Date.now();
        this.flowIdleTimeoutMs = parseInt(process.env.ASYX_UDP_FLOW_IDLE_TIMEOUT_MS || "60000", 10);
        this.flowCleanupTimer = null;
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
                this.log.info({ leaseId: a.leaseId, relayUrl: a.relayUrl }, 'udp.tunnel.reassigned');
                this.jwt = a.jwt;
                if (a.relayUrl)
                    this.relayUrl = a.relayUrl;
                if (a.leaseId)
                    this.leaseId = a.leaseId;
                if (a.relayId)
                    this.relayId = a.relayId;
                return true;
            },
            kind: 'udp',
            log: this.log,
            connect: () => this._attemptConnect(),
            onGiveUp: (reason, clockError) => {
                this.log.info({ reason }, 'UDP tunnel exiting: relay connection could not be restored');
                this.exit(1, clockError);
            },
        });
    }
    async open() {
        await this._attemptConnect();
    }
    async _attemptConnect() {
        const freshJwt = this.getJwt ? this.getJwt() : null;
        if (freshJwt)
            this.jwt = freshJwt;
        return new Promise((resolve, reject) => {
            if (!this.relayUrl) {
                const error = (new Error('UDP_RELAY_UNAVAILABLE: Missing relayUrl in assignment'));
                error.code = 'UDP_RELAY_UNAVAILABLE';
                this.log.error('udp.ws.missing_relayUrl', { relayUrl: this.relayUrl });
                reject(error);
                return;
            }
            let wsUrl = this.relayUrl;
            try {
                const urlObj = new URL(this.relayUrl);
                if (!urlObj.pathname.includes('/udp')) {
                    this.log.warn('udp.ws.path_mismatch', {
                        relayUrl: this.relayUrl,
                        pathname: urlObj.pathname,
                        note: 'Expected /udp path, adjusting'
                    });
                    urlObj.pathname = '/udp';
                    wsUrl = urlObj.toString();
                }
                if (this.leaseId && !urlObj.searchParams.has('leaseId')) {
                    urlObj.searchParams.set('leaseId', this.leaseId);
                }
                urlObj.searchParams.delete('token');
                if (!this.jwt) {
                    const error = (new Error('UDP_RELAY_UNAVAILABLE: Missing JWT for UDP tunnel'));
                    error.code = 'UDP_RELAY_UNAVAILABLE';
                    reject(error);
                    return;
                }
                wsUrl = urlObj.toString();
            }
            catch (urlError) {
                const error = (new Error(`UDP_RELAY_UNAVAILABLE: Invalid relayUrl format: ${urlError.message}`));
                error.code = 'UDP_RELAY_UNAVAILABLE';
                this.log.error('udp.ws.invalid_relayUrl', {
                    relayUrl: this.relayUrl,
                    error: urlError.message
                });
                reject(error);
                return;
            }
            (async () => {
                try {
                    if (this.verifiedJwt && this.verifiedJwt === this.jwt) {
                        this._setupWebSocketConnection(wsUrl, resolve, reject);
                        return;
                    }
                    const { verifyAssignmentJWT } = await import('../lib/jwt-verifier.js');
                    const payload = await verifyAssignmentJWT(this.jwt, {
                        relayId: this.relayId,
                        protocol: 'udp',
                        tunnelMode: 'udpWs-v1',
                        leaseId: this.leaseId
                    });
                    this.log.debug('udp.jwt.verified', {
                        relayId: payload.relayId,
                        leaseId: payload.leaseId,
                        protocol: payload.protocol,
                        tunnelMode: payload.tunnelMode
                    });
                    this.verifiedJwt = this.jwt;
                    this._setupWebSocketConnection(wsUrl, resolve, reject);
                }
                catch (jwtError) {
                    const error = (new Error(`UDP_RELAY_UNAVAILABLE: JWT verification failed: ${jwtError.message}`));
                    error.code = 'UDP_RELAY_UNAVAILABLE';
                    error.cause = jwtError;
                    this.log[clockErrorFor(jwtError) ? 'debug' : 'error']('udp.jwt.verification_failed', {
                        error: jwtError.message,
                        code: jwtError.code,
                        leaseId: this.leaseId,
                        relayId: this.relayId
                    });
                    reject(error);
                }
            })();
        });
    }
    _setupWebSocketConnection(wsUrl, resolve, reject) {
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
        const wsOptions = {
            headers: {
                'Authorization': `Bearer ${this.jwt}`,
                'X-Asyx-DeviceId': this.deviceId,
                'X-Asyx-RequestId': this.requestId
            },
            rejectUnauthorized: true,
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
            this.log.info({ leaseId: this.leaseId, targetHost: this.targetHost, targetPort: this.targetPort }, 'udp.tunnel.ws.open');
            this.startPingKeepalive();
            this.startFlowCleanup();
            resolve();
        });
        ws.on('message', (data, isBinary) => {
            this.lastInboundMs = steadyNow();
            const isActuallyBinary = isBinary || Buffer.isBuffer(data);
            if (isActuallyBinary) {
                this.handleBinaryFrame(data);
                return;
            }
            this.log.warn({ size: (data).length, isBinary }, 'udp.text_frame_rejected', {
                note: 'UDP tunnel only accepts binary udpWs-v1 frames'
            });
            this.handleProtocolViolation(new UdpV1FramingError('Text frame received in UDP tunnel', 'INVALID_FRAME_TYPE'));
        });
        ws.on('close', (code, reason) => {
            const reasonStr = reason?.toString() || '';
            if (!opened) {
                const error = (new Error(`UDP_RELAY_UNAVAILABLE: WebSocket connection failed: ${failure?.message || `closed before open (code ${code})`}`));
                error.code = 'UDP_RELAY_UNAVAILABLE';
                error.closeCode = code;
                error.cause = failure;
                this.stopPingKeepalive();
                this.stopFlowCleanup();
                if (!this.everOpened) {
                    const clockError = clockErrorFor(failure);
                    this.log[clockError ? 'debug' : 'error']('UDP tunnel exiting due to WebSocket error');
                    this.exit(1, clockError);
                }
                reject(error);
                return;
            }
            this._onDropped(code, reasonStr);
        });
        ws.on('error', (err) => {
            failure = err;
            this.log[clockErrorFor(err) ? 'debug' : 'error']({ err: err.message, code: err.code }, 'udp.tunnel.ws.error');
        });
    }
    _onDropped(code, reasonStr) {
        const isNormalClose = code === 1000 && (reasonStr === 'closing' || reasonStr === '');
        if (isNormalClose) {
            this.log.debug({ code, reason: reasonStr }, 'udp.tunnel.ws.closed');
        }
        else {
            this.log.warn({ code, reason: reasonStr }, 'udp.tunnel.ws.closed');
        }
        this.stopPingKeepalive();
        this.stopFlowCleanup();
        this.closeAllFlowSockets();
        this.frameBuffer = Buffer.alloc(0);
        if (this.closing)
            return;
        const verdict = classifyDrop(code, reasonStr);
        if (this.reconnectEnabled && verdict.fatal && reasonStr === 'lease_closed' && this.reassign) {
            this.log.warn({ code, reason: reasonStr }, 'udp.tunnel.lease_closed.reassigning');
            this.reconnector.onAuthFailure().then((got) => {
                if (got && !this.closing) {
                    this.reconnector.run('lease_closed_reassigned');
                    return;
                }
                this.log.info({ reason: verdict.reason }, 'UDP tunnel exiting due to WebSocket close');
                this.exit(1);
            }).catch(() => this.exit(1));
            return;
        }
        if (!this.reconnectEnabled || verdict.fatal) {
            this.log.info({ reason: verdict.reason }, 'UDP tunnel exiting due to WebSocket close');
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
                    if (err instanceof UdpV1FramingError) {
                        this.log.error({
                            error: err.message,
                            code: err.code,
                            frameType: frame.type,
                            flowId: frame.flowId,
                            payloadSize: frame.payload.length
                        }, 'udp.protocol_violation');
                        this.handleProtocolViolation(err);
                        return;
                    }
                    throw err;
                }
                this.routeFrame(frame);
            }
            catch (err) {
                if (err instanceof UdpV1FramingError) {
                    if (err.code === 'INCOMPLETE_FRAME') {
                        break;
                    }
                    this.log.error({
                        error: err.message,
                        code: err.code
                    }, 'udp.protocol_violation');
                    this.handleProtocolViolation(err);
                    return;
                }
                this.log.error({ error: err.message }, 'udp.frame_decode_error');
                this.handleProtocolViolation(new UdpV1FramingError(`Frame decode error: ${err.message}`, 'DECODE_ERROR'));
                return;
            }
        }
    }
    routeFrame(frame) {
        switch (frame.type) {
            case FrameType.UDP_DGRAM:
                this.handleUdpDatagram(frame);
                break;
            case FrameType.UDP_CLOSE:
                this.handleUdpClose(frame);
                break;
            case FrameType.PING:
                this.handlePing(frame);
                break;
            case FrameType.PONG:
                this.handlePong(frame);
                break;
            default:
                this.log.error({ frameType: frame.type }, 'udp.unknown_frame_type');
                this.handleProtocolViolation(new UdpV1FramingError(`Unknown frame type: ${frame.type}`, 'UNKNOWN_FRAME_TYPE'));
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
        }, 'udp.protocol_violation_closing_tunnel');
        this.closeAllFlowSockets();
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.close(1003, `Protocol violation: ${error.message}`);
        }
        else if (this.ws) {
            this.ws.terminate();
        }
    }
    handleUdpDatagram(frame) {
        const flowId = frame.flowId;
        const now = steadyNow();
        let flowState = this.flowMap.get(flowId);
        let socket = flowState?.socket;
        if (!socket) {
            if (!this.dialAddress || !this.dialFamily) {
                this.log.warn({
                    flowId,
                    targetHost: this.targetHost,
                    note: 'Refusing non-loopback UDP dial'
                }, 'udp.flow.dial.refused');
                return;
            }
            socket = dgram.createSocket(this.dialFamily);
            this.socketToFlowId.set(socket, flowId);
            flowState = { socket, lastSeen: now, connected: false, pendingPayload: frame.payload };
            this.flowMap.set(flowId, flowState);
            socket.bind(0, this.dialAddress, () => {
                const address = socket.address();
                this.log.debug({
                    flowId,
                    localAddress: address.address,
                    localPort: address.port,
                    targetHost: this.dialAddress,
                    targetPort: this.targetPort
                }, 'udp.flow.socket.bound');
                socket.connect(this.targetPort, this.dialAddress, () => {
                    this.log.debug({
                        flowId,
                        targetHost: this.dialAddress,
                        targetPort: this.targetPort
                    }, 'udp.flow.socket.connected');
                    flowState.connected = true;
                    socket.on('message', (msg, rinfo) => {
                        const socketFlowId = this.socketToFlowId.get(socket);
                        if (socketFlowId === flowId) {
                            this.handleLocalDatagram(msg, rinfo, flowId);
                        }
                        else {
                            this.log.error({
                                flowId,
                                socketFlowId,
                                note: 'FlowId mismatch in socket message handler'
                            }, 'udp.flow.socket.mismatch');
                        }
                    });
                    socket.on('error', (err) => {
                        this.log.error({
                            flowId,
                            error: err.message,
                            code: err.code
                        }, 'udp.flow.socket.error');
                        if (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH') {
                            this.log.warn({
                                flowId,
                                targetHost: this.dialAddress,
                                targetPort: this.targetPort,
                                note: 'Target app may not be listening on this port'
                            }, 'udp.target.unreachable');
                        }
                    });
                    if (flowState.pendingPayload) {
                        this.sendDatagramToApp(socket, flowId, flowState.pendingPayload);
                        flowState.pendingPayload = null;
                    }
                });
            });
        }
        else {
            flowState.lastSeen = now;
            if (flowState.connected) {
                this.sendDatagramToApp(socket, flowId, frame.payload);
            }
            else {
                flowState.pendingPayload = frame.payload;
            }
        }
    }
    sendDatagramToApp(socket, flowId, payload) {
        if (!socket || this.protocolViolation) {
            return;
        }
        socket.send(payload, (err) => {
            if (err) {
                this.log.error({
                    flowId,
                    error: err.message,
                    code: err.code,
                    targetHost: this.targetHost,
                    targetPort: this.targetPort
                }, 'udp.datagram.send_error');
            }
            else {
                this.log.debug({
                    flowId,
                    size: payload.length,
                    targetHost: this.targetHost,
                    targetPort: this.targetPort
                }, 'udp.datagram.delivered');
            }
        });
    }
    handleUdpClose(frame) {
        const flowId = frame.flowId;
        this.log.debug({ flowId }, 'udp.flow.close');
        const flowState = this.flowMap.get(flowId);
        if (flowState?.socket) {
            flowState.socket.close();
            this.socketToFlowId.delete(flowState.socket);
            this.log.debug({ flowId }, 'udp.flow.socket.closed');
        }
        this.flowMap.delete(flowId);
    }
    handlePing(frame) {
        this.lastPongMs = Date.now();
        if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
            try {
                const pongFrame = encodeFrame({
                    type: FrameType.PONG,
                    flowId: 0,
                    payload: frame.payload
                });
                this.ws.send(pongFrame, { binary: true });
            }
            catch (err) {
                this.log.error({ error: err.message }, 'udp.pong.encode_error');
            }
        }
    }
    handlePong(frame) {
        this.lastPongMs = Date.now();
    }
    handleLocalDatagram(msg, rinfo, flowId) {
        if (!flowId) {
            this.log.error({
                note: 'flowId not provided to handleLocalDatagram - this should not happen'
            }, 'udp.datagram.flow_missing');
            return;
        }
        if (!this.flowMap.has(flowId)) {
            this.log.warn({
                flowId,
                note: 'Received datagram on closed/evicted flow'
            }, 'udp.datagram.flow_closed');
            return;
        }
        if (msg.length > 65536) {
            this.log.error({
                size: msg.length,
                maxSize: 65536
            }, 'udp.datagram.oversize');
            return;
        }
        if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.protocolViolation) {
            try {
                const frame = encodeFrame({
                    type: FrameType.UDP_DGRAM,
                    flowId: flowId,
                    payload: msg
                });
                this.ws.send(frame, { binary: true });
                this.log.debug({
                    flowId,
                    size: msg.length,
                    note: 'App response forwarded with flowId (per-flow socket)'
                }, 'udp.datagram.sent');
            }
            catch (err) {
                if (err instanceof UdpV1FramingError) {
                    this.log.error({ flowId, error: err.message }, 'udp.frame_encode_error');
                    this.handleProtocolViolation(err);
                }
                else {
                    this.log.error({ flowId, error: err.message }, 'udp.send_error');
                }
            }
        }
    }
    startPingKeepalive() {
        this.stopPingKeepalive();
        if (this.pingIntervalMs <= 0) {
            this.log.debug('PING keepalive disabled (ASYX_UDP_PING_INTERVAL_MS <= 0)');
            return;
        }
        this.pingTimer = setInterval(() => {
            this.sendPing();
        }, this.pingIntervalMs);
        this.log.debug({ interval: this.pingIntervalMs }, 'udp.ping.keepalive.started');
    }
    stopPingKeepalive() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
            this.log.debug('udp.ping.keepalive.stopped');
        }
    }
    sendPing() {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.protocolViolation) {
            return;
        }
        const silentMs = steadyNow() - this.lastInboundMs;
        if (silentMs > 3 * this.pingIntervalMs) {
            this.log.warn({ silentMs }, 'udp.ws.liveness_timeout');
            this.ws.terminate();
            return;
        }
        try {
            const pingFrame = encodeFrame({
                type: FrameType.PING,
                flowId: 0,
                payload: Buffer.from(Date.now().toString())
            });
            this.ws.send(pingFrame, { binary: true });
        }
        catch (err) {
            this.log.error({ error: err.message }, 'udp.ping.encode_error');
        }
    }
    startFlowCleanup() {
        if (this.flowIdleTimeoutMs <= 0) {
            return;
        }
        this.stopFlowCleanup();
        this.flowCleanupTimer = setInterval(() => {
            const now = steadyNow();
            const expiredFlows = [];
            for (const [flowId, flow] of this.flowMap.entries()) {
                if (now - flow.lastSeen > this.flowIdleTimeoutMs) {
                    expiredFlows.push(flowId);
                }
            }
            for (const flowId of expiredFlows) {
                const flowState = this.flowMap.get(flowId);
                if (flowState?.socket) {
                    flowState.socket.close();
                    this.socketToFlowId.delete(flowState.socket);
                    this.log.debug({ flowId }, 'udp.flow.socket.closed');
                }
                this.flowMap.delete(flowId);
                this.log.debug({ flowId }, 'udp.flow.idle_evicted');
            }
        }, 30000);
    }
    stopFlowCleanup() {
        if (this.flowCleanupTimer) {
            clearInterval(this.flowCleanupTimer);
            this.flowCleanupTimer = null;
        }
    }
    closeAllFlowSockets() {
        for (const [flowId, flowState] of this.flowMap.entries()) {
            if (flowState?.socket) {
                flowState.socket.close();
                this.socketToFlowId.delete(flowState.socket);
                this.log.debug({ flowId }, 'udp.flow.socket.closed');
            }
        }
        this.flowMap.clear();
    }
    close() {
        this.closing = true;
        this.reconnector.stop();
        this.stopPingKeepalive();
        this.stopFlowCleanup();
        this.closeAllFlowSockets();
        if (this.ws) {
            this.ws.close();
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
