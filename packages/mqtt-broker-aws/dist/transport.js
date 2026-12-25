import { loadAwsIotConfig } from "./config.js";
import mqtt from "mqtt";
import { computeBackoff } from "./backoff.js";
export class WaitForConnectError extends Error {
    reason;
    constructor(reason) {
        super(`waitForConnect ${reason}`);
        this.reason = reason;
        this.name = 'WaitForConnectError';
    }
}
export class AwsIotTransport {
    client;
    onMsg;
    onConn;
    onDisc;
    wired = false;
    logger;
    connected = false;
    retryCount = 0;
    backoffMinMs = 1000;
    backoffMaxMs = 30000;
    connectWaiters = [];
    _waitForConnectPromise = null;
    _waitForConnectListeners = [];
    _connectOptions;
    _lastMqttError = null;
    _mqttTraceEnabled;
    _sessionClientId;
    tls;
    constructor(logger, tls) {
        this.logger = logger;
        this.tls = tls;
        this._mqttTraceEnabled = process.env.ASYX_MQTT_TRACE === '1';
    }
    getLastMqttError() {
        return this._lastMqttError;
    }
    setClientId(clientId) {
        this._sessionClientId = clientId;
    }
    async connect(opts) {
        const cfg = loadAwsIotConfig();
        const maker = this.tls?.connection;
        let first = typeof maker === "function" ? maker(cfg) : undefined;
        const stream = first !== undefined && first !== null ? () => { const s = first ?? maker(cfg); first = undefined; return s; } : undefined;
        if (!stream && typeof this.tls?.secureContext !== "function") {
            throw new Error("AwsIotTransport: no secureContext given; pass new AwsIotTransport(logger, { secureContext }) (0.2.0)");
        }
        const secureContextPromise = stream ? Promise.resolve(undefined) : Promise.resolve(this.tls.secureContext(cfg));
        const protocol = stream ? "tls" : (opts?.protocol ?? "wss");
        const port = opts?.port ?? 443;
        const keepalive = opts?.keepalive ?? 60;
        const clean = opts?.clean ?? false;
        const reconnectMin = opts?.reconnectMinMs ?? 1000;
        const reconnectMax = opts?.reconnectMaxMs ?? 30000;
        this.backoffMinMs = reconnectMin;
        this.backoffMaxMs = reconnectMax;
        const url = protocol === "tls"
            ? `mqtts://${cfg.endpoint}:${port}`
            : `wss://${cfg.endpoint}/mqtt`;
        const secureContext = await secureContextPromise;
        const clientId = this._sessionClientId || cfg.clientId;
        const mqttClientIdMode = process.env.ASYX_MQTT_CLIENTID_MODE || 'unique';
        const useCleanSession = mqttClientIdMode === 'legacy' ? clean : true;
        const reconnectPeriod = mqttClientIdMode === 'legacy' ? reconnectMin : 0;
        const connectOptions = {
            clientId,
            protocolVersion: 4,
            clean: useCleanSession,
            keepalive,
            reconnectPeriod,
            rejectUnauthorized: true,
        };
        if (secureContext !== undefined)
            connectOptions.secureContext = secureContext;
        if (protocol === "wss")
            connectOptions.wsOptions = { secureContext };
        if (port === 443) {
            connectOptions.ALPNProtocols = ['x-amzn-mqtt-ca'];
        }
        else if (port === 8883) {
            if (this.logger) {
                this.logger.warn('mqtt.legacy.port', { port });
            }
            else {
                console.warn("[mqtt] Using legacy port 8883; consider upgrading to port 443 with ALPN");
            }
        }
        this._connectOptions = { url, connectOptions, stream };
        await new Promise((resolve, reject) => {
            const c = this._open(this._connectOptions);
            c.once("connect", () => {
                this.connected = true;
                this.retryCount = 0;
                if (this.logger)
                    this.logger.info('mqtt.transport.connected', { url, keepalive, clean });
                this.client = c;
                this._wireEvents();
                this.connectWaiters.splice(0).forEach(w => { try {
                    clearTimeout(w.timeout);
                }
                catch { } w.resolve(); });
                resolve();
            });
            c.once("error", (err) => {
                this.connected = false;
                const e = err || {};
                const errorInfo = {
                    event: 'connect_error',
                    code: e.code,
                    message: e.message || String(err),
                    errno: e.errno,
                    name: e.name,
                    clientId: this._sessionClientId || cfg.clientId
                };
                this._lastMqttError = errorInfo;
                if (this.logger) {
                    this.logger.error('mqtt.transport.connect_error', { message: errorInfo.message, code: errorInfo.code, errno: errorInfo.errno, name: errorInfo.name });
                    this.logger.error('mqtt.transport.error.detail', { stage: 'connect', message: errorInfo.message, code: errorInfo.code, errno: errorInfo.errno, name: errorInfo.name });
                    if (this._mqttTraceEnabled) {
                        this.logger.info('mqtt.transport.trace', { ...errorInfo, reason: this._extractMqttReason(e.code) });
                    }
                }
                c.end(true);
                const error = err;
                this.connectWaiters.splice(0).forEach(w => { try {
                    clearTimeout(w.timeout);
                }
                catch { } w.reject(error); });
                reject(err);
            });
        });
    }
    _extractMqttReason(code) {
        if (!code)
            return 'unknown';
        const codeNum = typeof code === 'string' ? parseInt(code, 10) : code;
        const reasonMap = {
            4: 'bad_username_password',
            5: 'identifier_in_use',
            6: 'server_unavailable',
            7: 'bad_username_password',
            8: 'not_authorized'
        };
        return reasonMap[codeNum] || `code_${codeNum}`;
    }
    async end() {
        if (!this.client)
            return;
        await new Promise((resolve) => this.client.end(true, {}, () => resolve()));
        this.client = undefined;
        this.wired = false;
    }
    onMessage(fn) { this.onMsg = fn; }
    onConnect(cb) { this.onConn = cb; }
    onDisconnect(cb) { this.onDisc = cb; }
    async publish(p) {
        if (!this.client)
            throw new Error("not connected");
        const qos = p?.qos ?? 0;
        const retain = p?.retain ?? false;
        if (this.logger) {
            this.logger.debug('mqtt.transport.publish', { topic: p.topic, qos, retain, sizeBytes: p.payload?.length ?? 0 });
        }
        await new Promise((resolve, reject) => this.client.publish(p.topic, Buffer.from(p.payload), { qos, retain }, (e) => e ? reject(e) : resolve()));
    }
    async subscribe(topic, qos = 0) {
        if (!this.client)
            throw new Error("not connected");
        await new Promise((resolve, reject) => this.client.subscribe(topic, { qos }, (e) => e ? reject(e) : resolve()));
        this._wireEvents();
        return { topic, qos };
    }
    async unsubscribe(topic) {
        if (!this.client)
            return;
        await new Promise((resolve, reject) => this.client.unsubscribe(topic, (e) => e ? reject(e) : resolve()));
    }
    _wireEvents() {
        if (!this.client || this.wired)
            return;
        this.wired = true;
        if (this.onMsg) {
            this.client.on("message", (t, buf) => this.onMsg({ topic: t, payload: new Uint8Array(buf) }));
        }
        this.client.on("connect", () => {
            this.connected = true;
            this.retryCount = 0;
            try {
                this.client.options.reconnectPeriod = this.backoffMinMs;
            }
            catch { }
            if (this.onConn) {
                try {
                    this.onConn();
                }
                catch { }
            }
            this.connectWaiters.splice(0).forEach(w => { try {
                clearTimeout(w.timeout);
            }
            catch { } w.resolve(); });
        });
        const captureMqttEvent = (event, err, clientId) => {
            const cfg = this._connectOptions ? this._connectOptions.connectOptions : null;
            const errorInfo = {
                event,
                code: err?.code,
                message: err?.message || (err ? String(err) : undefined),
                errno: err?.errno,
                name: err?.name,
                clientId: clientId || this._sessionClientId || cfg?.clientId
            };
            this._lastMqttError = errorInfo;
            if (this._mqttTraceEnabled && this.logger) {
                this.logger.info('mqtt.transport.trace', {
                    ...errorInfo,
                    reason: errorInfo.code ? this._extractMqttReason(errorInfo.code) : undefined
                });
            }
            return errorInfo;
        };
        this.client.on("close", () => {
            this.connected = false;
            const cfg = this._connectOptions ? this._connectOptions.connectOptions : null;
            captureMqttEvent('close', undefined, cfg?.clientId);
            if (this.logger)
                this.logger.warn('mqtt.transport.close', { event: 'close' });
            this._scheduleBackoff();
            if (this.onDisc) {
                try {
                    this.onDisc();
                }
                catch { }
            }
        });
        this.client.on("end", () => {
            this.connected = false;
            const cfg = this._connectOptions ? this._connectOptions.connectOptions : null;
            captureMqttEvent('end', undefined, cfg?.clientId);
            if (this.logger)
                this.logger.warn('mqtt.transport.end', { event: 'end' });
            if (this.onDisc) {
                try {
                    this.onDisc();
                }
                catch { }
            }
        });
        this.client.on("error", (err) => {
            this.connected = false;
            const cfg = this._connectOptions ? this._connectOptions.connectOptions : null;
            const errorInfo = captureMqttEvent('error', err, cfg?.clientId);
            if (this.logger) {
                this.logger.error('mqtt.transport.error', { message: errorInfo.message || String(err), code: errorInfo.code });
                this.logger.error('mqtt.transport.error.detail', { stage: 'runtime', message: errorInfo.message, code: errorInfo.code, errno: errorInfo.errno, name: errorInfo.name });
            }
            const errAny = err;
            if (errAny?.code === 'ECONNRESET') {
                if (this.logger) {
                    this.logger.info('mqtt.transport.force_reconnect.econnreset', { reason: 'ECONNRESET detected, forcing immediate reconnect' });
                }
                this.forceReconnect().catch((forceErr) => {
                    if (this.logger) {
                        this.logger.warn('mqtt.transport.force_reconnect.econnreset.failed', { error: String(forceErr) });
                    }
                    this._scheduleBackoff((errAny?.code || errAny?.errno));
                });
            }
            else {
                this._scheduleBackoff((errAny?.code || errAny?.errno));
            }
            if (this.onDisc) {
                try {
                    this.onDisc(err);
                }
                catch { }
            }
        });
        this.client.on("offline", () => {
            this.connected = false;
            const cfg = this._connectOptions ? this._connectOptions.connectOptions : null;
            captureMqttEvent('offline', undefined, cfg?.clientId);
            if (this.logger)
                this.logger.warn('mqtt.transport.offline', { event: 'offline' });
            this._scheduleBackoff('offline');
            if (this.onDisc) {
                try {
                    this.onDisc(new Error("offline"));
                }
                catch { }
            }
        });
        this.client.on("reconnect", () => {
            if (this.logger)
                this.logger.info('mqtt.transport.reconnect', { retryCount: this.retryCount });
        });
    }
    _scheduleBackoff(reason) {
        this.retryCount += 1;
        const nextDelay = computeBackoff(this.retryCount, this.backoffMinMs, this.backoffMaxMs);
        try {
            this.client.options.reconnectPeriod = nextDelay;
        }
        catch { }
        if (this.logger)
            this.logger.warn('mqtt.transport.backoff.scheduled', { retryCount: this.retryCount, delayMs: nextDelay, reason });
    }
    isControlPlaneConnected() { return this.connected; }
    waitForConnect(timeoutMs = 30000) {
        if (this.connected) {
            if (this.logger) {
                this.logger.info('mqtt.transport.wait_for_connect.start', { timeoutMs });
                this.logger.info('mqtt.transport.wait_for_connect.success', { elapsedMs: 0 });
            }
            return Promise.resolve();
        }
        if (this._waitForConnectPromise) {
            if (this.logger) {
                this.logger.debug('mqtt.transport.wait_for_connect.concurrent', { timeoutMs });
            }
            return this._waitForConnectPromise;
        }
        const startMs = Date.now();
        if (this.logger) {
            this.logger.info('mqtt.transport.wait_for_connect.start', { timeoutMs });
        }
        this._waitForConnectPromise = new Promise((resolve, reject) => {
            let timeoutId = null;
            const cleanup = () => {
                if (timeoutId) {
                    clearTimeout(timeoutId);
                    timeoutId = null;
                }
                this._waitForConnectListeners.forEach(remove => remove());
                this._waitForConnectListeners = [];
                this._waitForConnectPromise = null;
            };
            if (timeoutMs > 0) {
                timeoutId = setTimeout(() => {
                    cleanup();
                    if (this.logger) {
                        this.logger.warn('mqtt.transport.wait_for_connect.timeout', { timeoutMs });
                    }
                    reject(new WaitForConnectError('timeout'));
                }, timeoutMs);
            }
            const onSuccess = () => {
                cleanup();
                const elapsedMs = Date.now() - startMs;
                if (this.logger) {
                    this.logger.info('mqtt.transport.wait_for_connect.success', { elapsedMs });
                }
                resolve();
            };
            const isTerminal = () => {
                if (!this.client)
                    return true;
                const reconnecting = this.client.reconnecting === true;
                return !reconnecting;
            };
            const onTerminal = (reason) => {
                if (!isTerminal()) {
                    return;
                }
                cleanup();
                if (this.logger) {
                    this.logger.warn('mqtt.transport.wait_for_connect.aborted', { reason });
                }
                this.recreateClient();
                reject(new WaitForConnectError('terminated'));
            };
            if (this.client) {
                const onConnect = () => onSuccess();
                const onReconnect = () => onSuccess();
                this.client.once('connect', onConnect);
                this.client.once('reconnect', onReconnect);
                this._waitForConnectListeners.push(() => {
                    this.client?.removeListener('connect', onConnect);
                    this.client?.removeListener('reconnect', onReconnect);
                });
                const onEnd = () => onTerminal('end');
                const onClose = () => onTerminal('close');
                const onError = (err) => {
                    if (isTerminal()) {
                        onTerminal(`error: ${err.message}`);
                    }
                };
                this.client.once('end', onEnd);
                this.client.once('close', onClose);
                this.client.once('error', onError);
                this._waitForConnectListeners.push(() => {
                    this.client?.removeListener('end', onEnd);
                    this.client?.removeListener('close', onClose);
                    this.client?.removeListener('error', onError);
                });
            }
            else {
                cleanup();
                reject(new WaitForConnectError('terminated'));
            }
        });
        return this._waitForConnectPromise;
    }
    async forceReconnect() {
        if (this.logger) {
            this.logger.info('mqtt.transport.force_reconnect.start');
        }
        if (this.client) {
            try {
                this.client.end(true);
                await new Promise((resolve) => {
                    if (this.client) {
                        this.client.once('close', () => resolve());
                        setTimeout(() => resolve(), 2000);
                    }
                    else {
                        resolve();
                    }
                });
            }
            catch (err) {
                if (this.logger) {
                    this.logger.warn('mqtt.transport.force_reconnect.cleanup_error', { error: String(err) });
                }
            }
            this.client = undefined;
            this.wired = false;
            this.connected = false;
        }
        this.recreateClient();
        if (this.logger) {
            this.logger.info('mqtt.transport.force_reconnect.complete');
        }
    }
    _open(o) {
        if (o.stream)
            return new mqtt.MqttClient(o.stream, o.connectOptions);
        return mqtt.connect(o.url, o.connectOptions);
    }
    recreateClient() {
        if (!this._connectOptions) {
            if (this.logger) {
                this.logger.warn('mqtt.transport.recreate.skip', { reason: 'no_cached_options' });
            }
            return;
        }
        if (this.client) {
            try {
                this.client.end(true);
            }
            catch (err) {
            }
            this.client = undefined;
            this.wired = false;
            this.connected = false;
        }
        const { connectOptions } = this._connectOptions;
        const newClient = this._open(this._connectOptions);
        this.client = newClient;
        this._wireEvents();
        if (this.logger) {
            const clientId = connectOptions.clientId || 'unknown';
            this.logger.info('mqtt.transport.recreated', { clientId });
        }
    }
}
