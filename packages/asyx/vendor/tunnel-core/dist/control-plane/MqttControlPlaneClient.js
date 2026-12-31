import mqtt from 'mqtt';
import { ulid } from 'ulid';
import { serverNow, steadyNow, requestSent, messageArrived, clockErrorFor } from '../lib/server-clock.js';
import { openMqtt, tlsPresent } from '../keys.js';
export class MqttControlPlaneClient {
    constructor(opts) {
        this.url = opts.url;
        this.baseClientId = opts.baseClientId;
        this.mqttOptions = opts.mqttOptions ?? {};
        this.onConnected = opts.onConnected;
        this.onOffline = opts.onOffline;
        this.onFatalError = opts.onFatalError;
        this.onRefreshLease = opts.onRefreshLease;
        this.onLeaseClosed = opts.onLeaseClosed || null;
        this.refreshEarlySeconds = opts.refreshEarlySeconds ?? 675;
        this.maxReconnectDelayMs = opts.maxReconnectDelayMs ?? 5000;
        this.mode = opts.mode || (process.env.ASYX_MQTT_CLIENTID_MODE === 'legacy' ? 'legacy' : 'unique');
        this.logger = opts.logger;
        this.mqtt = opts.mqttLib || mqtt;
        this.ulidLib = opts.ulidLib;
        this.currentClientId = this.makeClientId();
        this.client = null;
        this.forceClosing = null;
        this.shuttingDown = false;
        this.mqttOnline = false;
        this.hardErrorCount = 0;
        this.transientErrorCount = 0;
        this.reconnectTimer = null;
        this.connectStartTime = null;
        this.everConnected = false;
        this.clockRefusal = null;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = parseInt(process.env.ASYX_MQTT_MAX_RECONNECT_ATTEMPTS || '20', 10);
        this.refreshTimer = null;
        this.refreshPending = false;
        this.refreshDeadlineMs = null;
        this.currentLeaseId = null;
        this.rearmTimeout = null;
        this.flushPendingRefreshTimer = null;
        this.watchdogTimer = null;
        this.WATCHDOG_TIMEOUT_MS = 60000;
        this._pendingMessageHandler = null;
    }
    async connect() {
        this.shuttingDown = false;
        return this.connectWithNewClient(true);
    }
    async disconnect(opts = {}) {
        if (!opts.preserveState) {
            this.shuttingDown = true;
        }
        this.clearReconnectTimer();
        this.clearRefreshTimer();
        this.clearWatchdog();
        this.clearRearmTimeout();
        this.clearFlushPendingRefreshTimer();
        if (!opts.preserveState) {
            this.refreshPending = false;
            this.refreshDeadlineMs = null;
        }
        this.mqttOnline = false;
        if (this.client) {
            const c = this.client;
            this.client = null;
            return new Promise((resolve) => {
                try {
                    c.end(true, {}, () => resolve());
                }
                catch {
                    resolve();
                }
            });
        }
    }
    async forceReconnect(reason = 'manual') {
        this.logger?.debug('mqtt.control_plane.manual_reconnect', { reason });
        await this.disconnect({ preserveState: true });
        return this.connect();
    }
    async publish(topic, payload, opts = {}) {
        return new Promise((resolve, reject) => {
            if (!this.client || !this.mqttOnline) {
                return reject(new Error("MQTT offline"));
            }
            requestSent(payload);
            this.client.publish(topic, payload, opts, (err) => {
                if (err)
                    reject(err);
                else
                    resolve();
            });
        });
    }
    async subscribe(topic, qos = 0) {
        return new Promise((resolve, reject) => {
            if (!this.client || !this.mqttOnline) {
                return reject(new Error("MQTT offline"));
            }
            this.client.subscribe(topic, { qos }, (err) => {
                if (err)
                    reject(err);
                else
                    resolve();
            });
        });
    }
    scheduleRefresh(expMs, leaseId = null) {
        this.refreshDeadlineMs = expMs;
        if (leaseId) {
            this.currentLeaseId = leaseId;
        }
        this.clearRefreshTimer();
        const now = serverNow();
        const triggerAt = expMs - this.refreshEarlySeconds * 1000;
        const delayMs = Math.max(0, triggerAt - now);
        this.logger?.debug('mqtt.control_plane.refresh.scheduled', {
            expEpochMs: expMs,
            leaseId: this.currentLeaseId,
            leadMs: this.refreshEarlySeconds * 1000,
            refreshAtEpochMs: triggerAt,
            skewMs: now - expMs,
            delayMs
        });
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            this.logger?.debug('mqtt.control_plane.refresh.timer_fired', {
                expEpochMs: expMs,
                leaseId: this.currentLeaseId,
                now: serverNow()
            });
            void this.refreshLeaseToken("scheduled");
        }, delayMs);
        if (this.refreshTimer) {
            this.refreshTimer.unref();
        }
        this.logger?.debug('mqtt.control_plane.refresh.timer_created', {
            expEpochMs: expMs,
            leaseId: this.currentLeaseId,
            delayMs,
            timerId: this.refreshTimer ? 'set' : 'null'
        });
    }
    isOnline() {
        return this.mqttOnline && this.client !== null;
    }
    getClientId() {
        return this.currentClientId;
    }
    setMessageHandler(handler) {
        const wrappedHandler = (topic, payload, packet) => {
            messageArrived(payload, { retained: packet?.retain === true });
            const payloadBytes = payload instanceof Buffer
                ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
                : payload instanceof Uint8Array
                    ? payload
                    : typeof payload === 'string'
                        ? new TextEncoder().encode(payload)
                        : new Uint8Array(Buffer.from(payload));
            handler({ topic, payload: payloadBytes });
        };
        if (this.client && this._pendingMessageHandler) {
            this.client.removeListener('message', this._pendingMessageHandler);
        }
        this._pendingMessageHandler = wrappedHandler;
        if (this.client && this.mqttOnline) {
            this.client.on('message', wrappedHandler);
        }
    }
    makeClientId() {
        if (this.mode === 'legacy') {
            return this.baseClientId;
        }
        const ulidValue = this.ulidLib ? this.ulidLib() : ulid();
        return `${this.baseClientId}_${ulidValue}`;
    }
    connectWithNewClient(initial = false) {
        if (this.shuttingDown)
            return Promise.resolve();
        if (this.client) {
            return Promise.resolve();
        }
        if (!initial && this.mode === 'unique') {
            this.currentClientId = this.makeClientId();
        }
        else if (initial) {
            this.currentClientId = this.makeClientId();
        }
        const options = {
            clientId: this.currentClientId,
            protocolVersion: 4,
            clean: true,
            keepalive: this.mqttOptions.keepalive ?? 25,
            reconnectPeriod: 0,
            rejectUnauthorized: true,
            connectTimeout: this.mqttOptions.connectTimeout ?? 8000,
            resubscribe: false,
            protocol: this.mqttOptions.protocol || 'mqtts',
            port: this.mqttOptions.port || 443,
            ALPNProtocols: this.mqttOptions.ALPNProtocols || ['x-amzn-mqtt-ca'],
        };
        this.logger?.debug('mqtt.control_plane.dial', {
            clientId: this.currentClientId,
            mode: this.mode,
            initial,
            ...tlsPresent(this.mqttOptions),
            rejectUnauthorized: options.rejectUnauthorized,
            alpnProtocols: options.ALPNProtocols
        });
        const client = openMqtt(this.mqtt, this.url, options, this.mqttOptions);
        this.client = client;
        this.mqttOnline = false;
        this.connectStartTime = steadyNow();
        this.startWatchdog();
        return new Promise((resolve, reject) => {
            let resolvedOrRejected = false;
            let hasConnected = false;
            let lastError = null;
            const onConnect = async () => {
                hasConnected = true;
                this.everConnected = true;
                this.clockRefusal = null;
                this.clearWatchdog();
                this.mqttOnline = true;
                this.hardErrorCount = 0;
                this.transientErrorCount = 0;
                this.reconnectAttempts = 0;
                this.connectStartTime = null;
                this.logger?.debug('mqtt.control_plane.connected', {
                    clientId: this.currentClientId
                });
                if (this._pendingMessageHandler) {
                    client.on('message', this._pendingMessageHandler);
                }
                try {
                    if (this.onConnected) {
                        await this.onConnected(client);
                    }
                }
                catch (e) {
                    this.handleFatal("onConnected_failed", e);
                }
                if (!resolvedOrRejected && initial) {
                    resolvedOrRejected = true;
                    resolve();
                }
                if (this.refreshPending) {
                    const now = serverNow();
                    const gracePeriodMs = 30000;
                    const timeUntilExpiry = this.refreshDeadlineMs ? (this.refreshDeadlineMs - now) : Infinity;
                    if (timeUntilExpiry < gracePeriodMs && timeUntilExpiry > 0) {
                        this.logger?.debug('mqtt.control_plane.refresh.grace_period', {
                            timeUntilExpiry,
                            gracePeriodMs
                        });
                    }
                    this.clearFlushPendingRefreshTimer();
                    this.flushPendingRefreshTimer = setTimeout(() => {
                        this.flushPendingRefreshTimer = null;
                        void this.refreshLeaseToken("pending_after_reconnect");
                    }, 500);
                    this.flushPendingRefreshTimer?.unref();
                }
                this.clearRearmTimeout();
                this.logger?.debug('jwt.refresh.rearm.scheduled', {
                    delayMs: 1000,
                    refreshDeadlineMs: this.refreshDeadlineMs,
                    leaseId: this.currentLeaseId,
                    refreshPending: this.refreshPending,
                    hasRefreshTimer: this.refreshTimer !== null
                });
                this.rearmTimeout = setTimeout(() => {
                    this.rearmTimeout = null;
                    this.ensureRefreshScheduled();
                }, 1000);
                this.rearmTimeout?.unref();
            };
            const endForClock = (err) => {
                const clockError = clockErrorFor(err);
                if (!clockError || this.shuttingDown || this.everConnected)
                    return false;
                this.handleFatal(clockError.code, clockError);
                if (!resolvedOrRejected) {
                    resolvedOrRejected = true;
                    reject(clockError);
                }
                return true;
            };
            const onError = (err) => {
                if (this.forceClosing === client || this.client !== client)
                    return;
                this.clockRefusal = clockErrorFor(err);
                if (err?.name === 'KeyError' && err.code && err.code !== 'key_try_again') {
                    this.handleFatal(err.code, err);
                    if (!resolvedOrRejected) {
                        resolvedOrRejected = true;
                        reject(err);
                    }
                    return;
                }
                if (endForClock(err))
                    return;
                lastError = err;
                let socketError = null;
                let streamError = null;
                try {
                    if (client.stream) {
                        streamError = client.stream._readableState?.error || client.stream._writableState?.error;
                    }
                    if (client.socket) {
                        socketError = client.socket.error || client.socket._socket?.error;
                    }
                }
                catch (e) {
                }
                const fault = this.classifyMqttFault("error", err, undefined, !hasConnected);
                this.logger?.debug('mqtt.control_plane.error', {
                    fault,
                    error: err?.message || String(err),
                    code: err?.code,
                    name: err?.name,
                    errno: err?.errno,
                    syscall: err?.syscall,
                    beforeConnect: !hasConnected,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId,
                    socketError: socketError ? { message: socketError.message, code: socketError.code } : undefined,
                    streamError: streamError ? { message: streamError.message, code: streamError.code } : undefined
                });
                this.handleFault(fault, err || socketError || streamError);
                if (!resolvedOrRejected && !initial) {
                    resolvedOrRejected = true;
                    reject(err);
                }
            };
            const onOffline = () => {
                this.logger?.debug('mqtt.control_plane.offline', {
                    beforeConnect: !hasConnected,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId,
                    lastError: lastError ? {
                        code: lastError.code,
                        message: lastError.message,
                        name: lastError.name
                    } : undefined
                });
                if (!hasConnected) {
                    const fault = this.classifyMqttFault("error", lastError || undefined, undefined, true);
                    this.handleFault(fault, lastError || new Error("MQTT went offline before connect"));
                }
            };
            const onClose = (...args) => {
                if (this.client === client && endForClock(lastError))
                    return;
                const closeCode = args[0] !== undefined && typeof args[0] === 'number' ? args[0] : undefined;
                const closeReason = args[1] !== undefined ? String(args[1]) : undefined;
                const hadError = args[0] === true || (closeCode === undefined && args[0] === true);
                const isBeforeConnect = !hasConnected;
                let clientState = {};
                try {
                    if (client) {
                        clientState = {
                            connected: client.connected,
                            disconnecting: client.disconnecting,
                            reconnecting: client.reconnecting,
                            options: {
                                clientId: client.options?.clientId,
                                protocol: client.options?.protocol,
                                protocolVersion: client.options?.protocolVersion
                            }
                        };
                        if (client.stream) {
                            clientState.streamState = {
                                readable: client.stream.readable,
                                writable: client.stream.writable,
                                destroyed: client.stream.destroyed
                            };
                        }
                    }
                }
                catch (e) {
                }
                const fault = this.classifyMqttFault("close", lastError || undefined, closeCode, isBeforeConnect);
                const codeStr = closeCode !== undefined && closeCode !== null
                    ? String(closeCode)
                    : (lastError?.code ? String(lastError.code) : (hadError ? 'error' : 'unknown'));
                this.logger?.debug('mqtt.control_plane.close', {
                    fault,
                    closeCode: codeStr,
                    closeReason: closeReason || undefined,
                    hadError: hadError || undefined,
                    beforeConnect: isBeforeConnect,
                    lastError: lastError ? {
                        code: lastError.code,
                        message: lastError.message,
                        name: lastError.name,
                        stack: lastError.stack
                    } : undefined,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId,
                    clientState: Object.keys(clientState).length > 0 ? clientState : undefined,
                    diagnostic: isBeforeConnect && !lastError ?
                        'Connection closed before MQTT handshake. Likely causes: AWS IoT policy mismatch, certificate auth failure, or TLS handshake rejection. Check AWS IoT policy allows clientId pattern: ' + this.baseClientId + '*' : undefined
                });
                this.handleFault(fault, lastError || (hadError ? new Error('MQTT connection had error') : undefined));
            };
            const onEnd = () => {
                const isBeforeConnect = !hasConnected;
                const fault = this.classifyMqttFault("close", lastError || undefined, undefined, isBeforeConnect);
                this.logger?.debug('mqtt.control_plane.end', {
                    fault,
                    beforeConnect: isBeforeConnect,
                    lastError: lastError ? {
                        code: lastError.code,
                        message: lastError.message,
                        name: lastError.name
                    } : undefined,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId
                });
                this.handleFault(fault, lastError);
            };
            client.on("connect", onConnect);
            client.on("error", onError);
            client.on("offline", onOffline);
            client.on("close", onClose);
            client.on("end", onEnd);
            try {
                if (client.stream) {
                    client.stream.on('error', (streamErr) => {
                        if (!lastError) {
                            lastError = streamErr;
                        }
                        this.logger?.debug('mqtt.control_plane.stream.error', {
                            error: streamErr?.message || String(streamErr),
                            code: streamErr?.code,
                            errno: streamErr?.errno,
                            syscall: streamErr?.syscall,
                            beforeConnect: !hasConnected,
                            clientId: this.currentClientId
                        });
                    });
                    if (client.stream.once) {
                        client.stream.once('secureConnect', () => {
                            this.logger?.debug('mqtt.control_plane.tls.secure_connect', {
                                clientId: this.currentClientId,
                                authorized: client.stream?.authorized,
                                authorizationError: client.stream?.authorizationError?.message
                            });
                        });
                    }
                }
                if (client.socket) {
                    client.socket.on('error', (socketErr) => {
                        if (!lastError) {
                            lastError = socketErr;
                        }
                        this.logger?.debug('mqtt.control_plane.socket.error', {
                            error: socketErr?.message || String(socketErr),
                            code: socketErr?.code,
                            errno: socketErr?.errno,
                            syscall: socketErr?.syscall,
                            beforeConnect: !hasConnected,
                            clientId: this.currentClientId
                        });
                    });
                    if (client.socket.authorized !== undefined) {
                        this.logger?.debug('mqtt.control_plane.tls.authorization', {
                            clientId: this.currentClientId,
                            authorized: client.socket.authorized,
                            authorizationError: client.socket.authorizationError?.message
                        });
                    }
                }
            }
            catch (e) {
                this.logger?.debug('mqtt.control_plane.internal_state_access_error', {
                    error: e?.message,
                    clientId: this.currentClientId
                });
            }
        });
    }
    classifyMqttFault(event, err, closeCode, beforeConnect = false) {
        const code = (err && (err.code)) || undefined;
        const name = (err && (err.name)) || "";
        const msg = (err && (err.message)) || "";
        if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
            return "transient";
        }
        if (beforeConnect) {
            return "hard";
        }
        if (event === "close" && closeCode === 1000) {
            return "soft";
        }
        if (code === "ECONNRESET" ||
            code === "ETIMEDOUT" ||
            code === "EPIPE") {
            return "hard";
        }
        if (name.includes("TLS") ||
            msg.includes("certificate") ||
            msg.includes("TLS") ||
            String(code || "").includes("CERT") ||
            msg.includes("authentication") ||
            msg.includes("authorization") ||
            msg.includes("policy")) {
            return "hard";
        }
        if (event === "close" && closeCode !== undefined && closeCode !== null) {
            if (closeCode >= 1 && closeCode <= 5) {
                return "hard";
            }
        }
        return "soft";
    }
    handleFault(kind, err) {
        if (this.shuttingDown)
            return;
        this.mqttOnline = false;
        this.clearWatchdog();
        const reason = err?.message || err?.code || kind;
        this.onOffline?.(reason);
        if (kind === "transient") {
            this.transientErrorCount++;
            this.logger?.debug('mqtt.control_plane.fault.transient', {
                transientErrorCount: this.transientErrorCount,
                reconnectAttempts: this.reconnectAttempts,
                reason,
                clientId: this.currentClientId,
                baseClientId: this.baseClientId
            });
            this.forceCloseClient();
            this.scheduleReconnect(false, { transient: true });
            return;
        }
        if (kind === "hard") {
            this.hardErrorCount++;
            this.reconnectAttempts++;
            if (this.reconnectAttempts >= this.maxReconnectAttempts) {
                const errorDetails = {
                    reason: 'max_reconnect_attempts_exceeded',
                    attempts: this.reconnectAttempts,
                    hardErrorCount: this.hardErrorCount,
                    lastError: err ? {
                        code: err.code,
                        message: err.message,
                        name: err.name
                    } : undefined,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId,
                    policyInfo: `Check AWS IoT policy for clientId pattern: ${this.baseClientId}*`
                };
                this.logger?.[this.clockRefusal ? 'debug' : 'error']('mqtt.control_plane.fatal', errorDetails);
                this.handleFatal('max_reconnect_attempts', new Error(`MQTT connection failed after ${this.reconnectAttempts} attempts. ` +
                    `Last error: ${err?.message || err?.code || 'unknown'}. ` +
                    `Check AWS IoT policy for clientId pattern: ${this.baseClientId}*`));
                return;
            }
            this.logger?.debug('mqtt.control_plane.fault.hard', {
                hardErrorCount: this.hardErrorCount,
                reconnectAttempts: this.reconnectAttempts,
                maxAttempts: this.maxReconnectAttempts,
                reason,
                clientId: this.currentClientId,
                baseClientId: this.baseClientId
            });
            this.forceCloseClient();
            this.scheduleReconnect(true);
        }
        else {
            this.reconnectAttempts++;
            if (this.reconnectAttempts >= this.maxReconnectAttempts) {
                const errorDetails = {
                    reason: 'max_reconnect_attempts_exceeded',
                    attempts: this.reconnectAttempts,
                    lastError: err ? {
                        code: err.code,
                        message: err.message,
                        name: err.name
                    } : undefined,
                    clientId: this.currentClientId,
                    baseClientId: this.baseClientId
                };
                this.logger?.[this.clockRefusal ? 'debug' : 'error']('mqtt.control_plane.fatal', errorDetails);
                this.handleFatal('max_reconnect_attempts', new Error(`MQTT connection failed after ${this.reconnectAttempts} attempts. ` +
                    `Last error: ${err?.message || err?.code || 'unknown'}`));
                return;
            }
            this.logger?.debug('mqtt.control_plane.fault.soft', {
                reconnectAttempts: this.reconnectAttempts,
                maxAttempts: this.maxReconnectAttempts,
                reason,
                clientId: this.currentClientId
            });
            this.forceCloseClient();
            this.scheduleReconnect(false);
        }
    }
    forceCloseClient() {
        if (!this.client)
            return;
        const client = this.client;
        this.forceClosing = client;
        try {
            client.removeAllListeners();
            client.on('error', () => { });
            client.end(true);
        }
        catch {
        }
        this.client = null;
        this.forceClosing = null;
    }
    scheduleReconnect(immediate, options = {}) {
        if (this.shuttingDown)
            return;
        if (this.reconnectTimer)
            return;
        const transient = options.transient === true;
        let delay;
        if (transient) {
            const expFactor = Math.min(Math.max(this.transientErrorCount - 1, 0), 4);
            const delayNoJitter = 1000 * Math.pow(2, expFactor);
            const jitter = Math.random() * 200;
            delay = Math.min(this.maxReconnectDelayMs, delayNoJitter + jitter);
        }
        else {
            const base = immediate ? 0 : 200;
            const expFactor = Math.min(this.hardErrorCount, 5);
            const delayNoJitter = this.hardErrorCount === 0 ? base : base * Math.pow(2, expFactor);
            const jitter = Math.random() * 200;
            delay =
                this.hardErrorCount === 0
                    ? base
                    : Math.min(this.maxReconnectDelayMs, delayNoJitter + jitter);
        }
        this.logger?.debug('mqtt.control_plane.reconnect.scheduled', {
            immediate: transient ? false : immediate,
            delay,
            hardErrorCount: this.hardErrorCount,
            transientErrorCount: this.transientErrorCount,
            attempt: this.hardErrorCount + 1
        });
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.connectWithNewClient().catch((err) => {
                this.logger?.debug('mqtt.control_plane.reconnect.attempt_failed', {
                    error: err?.message || String(err),
                    code: err?.code
                });
            });
        }, delay);
        if (this.reconnectTimer) {
            this.reconnectTimer.unref();
        }
    }
    startWatchdog() {
        this.clearWatchdog();
        this.watchdogTimer = setTimeout(() => {
            if (this.connectStartTime && steadyNow() - this.connectStartTime > this.WATCHDOG_TIMEOUT_MS) {
                this.logger?.debug('mqtt.control_plane.watchdog', {
                    elapsed: steadyNow() - this.connectStartTime,
                    clientId: this.currentClientId
                });
                this.handleFault("hard", new Error("Watchdog timeout: connection stuck in CONNECTING"));
            }
        }, this.WATCHDOG_TIMEOUT_MS);
        if (this.watchdogTimer) {
            this.watchdogTimer.unref();
        }
    }
    clearWatchdog() {
        if (this.watchdogTimer) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }
    }
    clearReconnectTimer() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }
    clearRefreshTimer() {
        if (this.refreshTimer) {
            this.logger?.debug('mqtt.control_plane.refresh.timer_cleared', {
                refreshDeadlineMs: this.refreshDeadlineMs,
                leaseId: this.currentLeaseId
            });
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
    }
    clearRearmTimeout() {
        if (this.rearmTimeout) {
            clearTimeout(this.rearmTimeout);
            this.rearmTimeout = null;
        }
    }
    clearFlushPendingRefreshTimer() {
        if (this.flushPendingRefreshTimer) {
            clearTimeout(this.flushPendingRefreshTimer);
            this.flushPendingRefreshTimer = null;
        }
    }
    async refreshLeaseToken(reason) {
        if (this.shuttingDown)
            return;
        if (this.refreshDeadlineMs && serverNow() > this.refreshDeadlineMs) {
            this.handleFatal("jwt_expired_before_refresh");
            return;
        }
        if (!this.client || !this.mqttOnline) {
            this.refreshPending = true;
            this.logger?.debug('mqtt.control_plane.refresh.pending', {
                reason,
                pending: true,
                refreshDeadlineMs: this.refreshDeadlineMs,
                leaseId: this.currentLeaseId
            });
            return;
        }
        try {
            this.logger?.debug('mqtt.control_plane.refresh.attempting', {
                reason,
                refreshDeadlineMs: this.refreshDeadlineMs,
                leaseId: this.currentLeaseId
            });
            const newExp = await this.onRefreshLease();
            this.refreshPending = false;
            if (newExp) {
                this.scheduleRefresh(newExp);
            }
        }
        catch (err) {
            if ((err?.code === 'LEASE_CLOSED' || err?.reason === 'lease_closed') && this.onLeaseClosed) {
                try {
                    const r = await this.onLeaseClosed();
                    this.refreshPending = false;
                    if (r?.leaseId)
                        this.currentLeaseId = r.leaseId;
                    if (r?.exp)
                        this.scheduleRefresh(r.exp, r.leaseId);
                    this.logger?.info?.('mqtt.control_plane.lease_reopened', { leaseId: r?.leaseId || null });
                    return;
                }
                catch (reopenErr) {
                    this.handleFatal('lease_closed_reopen_refused', reopenErr);
                    return;
                }
            }
            if (this.isOfflineError(err)) {
                this.refreshPending = true;
                this.logger?.debug('mqtt.control_plane.refresh.buffered', {
                    reason: 'connection_closed_during_refresh',
                    error: err?.message || String(err),
                    code: err?.code,
                    refreshDeadlineMs: this.refreshDeadlineMs,
                    leaseId: this.currentLeaseId
                });
                return;
            }
            if (this.refreshDeadlineMs && serverNow() > this.refreshDeadlineMs) {
                this.handleFatal("jwt_expired_before_refresh", err);
                return;
            }
            this.handleFatal("jwt_refresh_failed", err);
        }
    }
    isOfflineError(err) {
        const msg = (err && err.message) || "";
        const code = (err && err.code) || "";
        return (msg.includes("offline") ||
            msg.includes("not connected") ||
            msg.includes("Connection closed") ||
            code === "ECONNRESET" ||
            code === "ETIMEDOUT");
    }
    ensureRefreshScheduled() {
        const SAFETY_BUFFER_MS = 5 * 60 * 1000;
        this.logger?.debug('jwt.refresh.rearm.checking', {
            refreshDeadlineMs: this.refreshDeadlineMs,
            leaseId: this.currentLeaseId,
            refreshPending: this.refreshPending,
            hasRefreshTimer: this.refreshTimer !== null,
            mqttOnline: this.mqttOnline
        });
        if (!this.refreshDeadlineMs) {
            this.logger?.debug('jwt.refresh.rearm.skip', {
                reason: 'no_lease',
                refreshDeadlineMs: null,
                leaseId: this.currentLeaseId
            });
            return;
        }
        const now = serverNow();
        const expEpochMs = this.refreshDeadlineMs;
        const timeUntilExpiry = expEpochMs - now;
        if (timeUntilExpiry <= 0) {
            this.logger?.debug('jwt.refresh.rearm.skip', {
                reason: 'lease_expired',
                expEpochMs,
                leaseId: this.currentLeaseId,
                timeUntilExpiry
            });
            return;
        }
        if (this.refreshPending) {
            this.logger?.debug('jwt.refresh.rearm.skip', {
                reason: 'pending',
                refreshPending: true,
                expEpochMs,
                leaseId: this.currentLeaseId
            });
            return;
        }
        const nextRefreshMs = expEpochMs - (this.refreshEarlySeconds * 1000);
        const timeUntilNextRefresh = nextRefreshMs - now;
        const safetyBufferPointMs = expEpochMs - SAFETY_BUFFER_MS;
        const hasRefreshTimer = this.refreshTimer !== null;
        const needsRearm = !hasRefreshTimer || nextRefreshMs > safetyBufferPointMs;
        this.logger?.debug('jwt.refresh.rearm.calculated', {
            expEpochMs,
            leaseId: this.currentLeaseId,
            nextRefreshMs,
            timeUntilNextRefresh,
            safetyBufferPointMs,
            hasRefreshTimer,
            needsRearm,
            now
        });
        if (needsRearm) {
            const reason = !hasRefreshTimer ? 'no_timer' : 'approaching_expiration';
            this.logger?.debug('jwt.refresh.rearm', {
                reason,
                expEpochMs,
                leaseId: this.currentLeaseId,
                nextRefreshMs: hasRefreshTimer ? nextRefreshMs : null,
                timeUntilExpiry,
                safetyBufferMs: SAFETY_BUFFER_MS,
                hasRefreshTimer
            });
            void this.refreshLeaseToken('rearm');
        }
        else {
            this.logger?.debug('jwt.refresh.rearm.skip', {
                reason: 'safe_deadline',
                nextRefreshMs,
                expEpochMs,
                leaseId: this.currentLeaseId,
                timeUntilNextRefresh,
                timeUntilExpiry,
                safetyBufferPointMs
            });
        }
    }
    handleFatal(reason, err) {
        if (this.clockRefusal)
            err = this.clockRefusal;
        const errorDetails = {
            reason,
            error: err?.message || String(err),
            errorCode: err?.code,
            errorName: err?.name,
            clientId: this.currentClientId,
            baseClientId: this.baseClientId,
            reconnectAttempts: this.reconnectAttempts,
            hardErrorCount: this.hardErrorCount,
            policyInfo: `Check AWS IoT policy for clientId pattern: ${this.baseClientId}*`
        };
        if (clockErrorFor(err))
            this.logger?.debug('mqtt.control_plane.fatal', errorDetails);
        else
            this.logger?.error('mqtt.control_plane.fatal', errorDetails);
        this.onFatalError?.(reason, err);
        void this.disconnect();
    }
}
