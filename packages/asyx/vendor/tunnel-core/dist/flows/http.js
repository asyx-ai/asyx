import { randomUUID } from 'node:crypto';
import { sayGoodbye } from './goodbye.js';
import { ReopenLimiter, reopenPayload } from './reopen.js';
import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
import { LifecycleEmitter } from '../lifecycle.js';
import { ConnectionError, SetupRequiredError, RefusedError, InternalError } from '../errors.js';
import { createControlPlaneSession } from '../control-plane/session.js';
import { publishRefreshRequestWithErrorHandling } from '../lib/refresh-helpers.js';
import { adaptLogger } from '../lib/adapt-logger.js';
export function scheduleInitialHttpRefresh(mqttClient, assignment, logger) {
    if (mqttClient && assignment.jwt && assignment.leaseId) {
        try {
            const parts = assignment.jwt.split('.');
            if (parts.length === 3) {
                const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
                const expMs = payload.exp ? payload.exp * 1000 : null;
                if (expMs) {
                    mqttClient.scheduleRefresh(expMs, assignment.leaseId);
                    logger.debug('jwt.refresh.initial_scheduled', { expMs, leaseId: assignment.leaseId });
                }
                else {
                    logger.warn('jwt.refresh.initial_failed', { reason: 'no_exp_in_jwt' });
                }
            }
            else {
                logger.warn('jwt.refresh.initial_failed', { reason: 'invalid_jwt_format' });
            }
        }
        catch (error) {
            logger.warn('jwt.refresh.initial_failed', { reason: 'jwt_decode_error', error: error.message });
        }
    }
}
export class HttpTunnelHandle extends LifecycleEmitter {
    opts;
    tunnel = null;
    mqttClient = null;
    tunnelSession = randomUUID();
    reopenLimiter = new ReopenLimiter();
    core = null;
    assignment = null;
    constructor(o) {
        super();
        this.opts = { secGroupSlug: null, ...o };
    }
    async goodbye(timeoutMs = 2000) {
        return sayGoodbye(this, timeoutMs);
    }
    async open() {
        const { credentials, localPort, secGroupSlug, logger } = this.opts;
        this.setState('opening');
        const { MqttCore } = await import('@asyx/mqtt-core');
        const { waitForAssignment } = await import('../state/assignment.js');
        const { MqttControlPlaneTransport } = await import('../control-plane/MqttControlPlaneTransport.js');
        const { MessageIngress } = await import('../mqtt/ingress.js');
        const { dispatch: dispatchEvt } = await import('../mqtt/events/index.js');
        const CONTROL_PLANE_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_TIMEOUT_MS || '60000', 10);
        const baseClientId = credentials.clientId;
        const instanceIdRef = { instanceId: null };
        const tunnelInstanceRef = { tunnel: null };
        let coordinatorCoreRef = null;
        let coordinatorIngressRef = null;
        const deviceIdRef = credentials.clientId;
        const localPortRef = localPort;
        const secGroupSlugRef = secGroupSlug;
        const subscriptionReadyRef = { ready: false };
        let mqttClient;
        const onRefreshLease = async () => {
            if (!coordinatorCoreRef || !coordinatorIngressRef) {
                throw new Error("Coordinator not available for refresh");
            }
            const refreshInstanceId = mqttClient.getClientId();
            const { getAssignment, readRefreshAssignment, takeRefusedAnswer } = await import('../state/assignment.js');
            const { getOpenFields } = await import('../lib/open-fields.js');
            const currentAssignment = getAssignment(refreshInstanceId);
            if (!currentAssignment) {
                throw new Error(`No current assignment for refresh (instanceId: ${refreshInstanceId})`);
            }
            const leaseId = currentAssignment.leaseId;
            if (!leaseId) {
                throw new Error("No leaseId in current assignment");
            }
            const refreshRequestId = `refresh-${randomUUID()}`;
            const openFields = getOpenFields(deviceIdRef);
            const refreshPayload = {
                requestId: refreshRequestId,
                instanceId: refreshInstanceId,
                refreshOf: leaseId,
                proto: 'http',
                localPort: localPortRef,
                clientId: deviceIdRef,
                ...openFields
            };
            if (secGroupSlugRef) {
                refreshPayload.secGroupSlug = secGroupSlugRef;
            }
            const ackTopic = `asyx/tunnel/clients/${deviceIdRef}/evt/ack`;
            const cancelled = coordinatorIngressRef.cancelAwaitersByCriteria((awaiter) => {
                try {
                    const testMessage = {
                        topic: ackTopic,
                        payload: { type: 'open_ack', requestId: 'test' }
                    };
                    const matches = awaiter.criteria(testMessage);
                    return matches;
                }
                catch {
                    return false;
                }
            });
            if (cancelled > 0) {
                logger.debug('jwt.refresh.awaiter.cancelled_stale', {
                    refreshRequestId,
                    cancelledCount: cancelled,
                    reason: 'new_refresh_starting'
                });
            }
            if (!subscriptionReadyRef.ready) {
                logger.debug('jwt.refresh.waiting_for_subscription', { refreshRequestId });
                const maxWait = 2000;
                const startWait = steadyNow();
                while (!subscriptionReadyRef.ready && (steadyNow() - startWait) < maxWait) {
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                if (!subscriptionReadyRef.ready) {
                    logger.debug('jwt.refresh.subscription_not_ready', { refreshRequestId, waited: steadyNow() - startWait });
                }
                else {
                    logger.debug('jwt.refresh.subscription_ready', { refreshRequestId, waited: steadyNow() - startWait });
                }
            }
            const cmdOpenTopic = `asyx/tunnel/clients/${deviceIdRef}/cmd/open`;
            const ACK_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_ACK_TIMEOUT_MS || "20000", 10);
            logger.debug('jwt.refresh.awaiter.registered', {
                refreshRequestId,
                instanceId: refreshInstanceId,
                tunnelType: 'http',
                timeoutMs: ACK_TIMEOUT_MS,
                expectedType: 'open_ack'
            });
            const ackPromise = coordinatorIngressRef.registerAwaiter((message) => {
                try {
                    const parsed = message.payload;
                    const isAck = parsed && parsed.type === 'open_ack' && parsed.requestId === refreshRequestId;
                    const isReject = parsed && parsed.type === 'open_reject' && parsed.requestId === refreshRequestId;
                    if (parsed?.type === 'open_ack' || parsed?.type === 'open_reject') {
                        logger.debug('jwt.refresh.awaiter.checking', {
                            refreshRequestId,
                            receivedRequestId: parsed.requestId,
                            receivedType: parsed.type,
                            isAck,
                            isReject,
                            topic: message.topic
                        });
                    }
                    if (isReject) {
                        const reason = parsed.data?.reason || 'unknown';
                        if (reason === 'lease_closed' || reason === 'LEASE_CLOSED') {
                            const leaseClosedError = new Error('Lease is closed and cannot be refreshed');
                            leaseClosedError.code = 'LEASE_CLOSED';
                            leaseClosedError.reason = reason;
                            throw leaseClosedError;
                        }
                        const rejectError = new Error(`Refresh rejected: ${reason}`);
                        rejectError.code = 'REFRESH_REJECTED';
                        rejectError.reason = reason;
                        throw rejectError;
                    }
                    return isAck;
                }
                catch (e) {
                    if (e.code === 'LEASE_CLOSED' || e.code === 'REFRESH_REJECTED') {
                        throw e;
                    }
                    logger.debug('jwt.refresh.awaiter.criteria_error', {
                        refreshRequestId,
                        error: e.message
                    });
                    return false;
                }
            }, ACK_TIMEOUT_MS);
            const publishSuccess = await publishRefreshRequestWithErrorHandling(coordinatorCoreRef, cmdOpenTopic, refreshPayload, refreshRequestId, logger);
            if (publishSuccess === false) {
                const bufferedError = new Error('Connection closed during refresh publish');
                bufferedError.code = 'ECONNRESET';
                throw bufferedError;
            }
            let ackResult;
            try {
                ackResult = await ackPromise;
            }
            catch (error) {
                if (error.code === 'LEASE_CLOSED' || error.code === 'REFRESH_REJECTED') {
                    logger.error('jwt.refresh.rejected', {
                        reason: error.reason || 'unknown',
                        requestId: refreshRequestId,
                        action: 'fatal'
                    });
                    throw new Error(`Cannot refresh closed lease: ${error.reason || 'lease_closed'}`);
                }
                const timeoutError = error;
                logger.debug('jwt.refresh.timeout', {
                    error: timeoutError.message,
                    action: 'reconnect_and_retry',
                    requestId: refreshRequestId
                });
                const cancelled = coordinatorIngressRef.cancelAwaitersByCriteria((awaiter) => {
                    try {
                        const testMessage = {
                            topic: `asyx/tunnel/clients/${deviceIdRef}/evt/ack`,
                            payload: { type: 'open_ack', requestId: refreshRequestId }
                        };
                        return awaiter.criteria(testMessage);
                    }
                    catch {
                        return false;
                    }
                });
                if (cancelled > 0) {
                    logger.debug('jwt.refresh.awaiter.cancelled_duplicates', {
                        refreshRequestId,
                        cancelledCount: cancelled
                    });
                }
                await mqttClient.forceReconnect('ack_timeout');
                logger.debug('jwt.refresh.awaiter.retry_registered', {
                    refreshRequestId,
                    timeoutMs: ACK_TIMEOUT_MS
                });
                const retryAckPromise = coordinatorIngressRef.registerAwaiter((message) => {
                    try {
                        const parsed = message.payload;
                        const isAck = parsed && parsed.type === 'open_ack' && parsed.requestId === refreshRequestId;
                        const isReject = parsed && parsed.type === 'open_reject' && parsed.requestId === refreshRequestId;
                        if (parsed?.type === 'open_ack' || parsed?.type === 'open_reject') {
                            logger.debug('jwt.refresh.awaiter.retry_checking', {
                                refreshRequestId,
                                receivedRequestId: parsed.requestId,
                                receivedType: parsed.type,
                                isAck,
                                isReject,
                                topic: message.topic
                            });
                        }
                        if (isReject) {
                            const reason = parsed.data?.reason || 'unknown';
                            if (reason === 'lease_closed' || reason === 'LEASE_CLOSED') {
                                const leaseClosedError = new Error('Lease is closed and cannot be refreshed');
                                leaseClosedError.code = 'LEASE_CLOSED';
                                leaseClosedError.reason = reason;
                                throw leaseClosedError;
                            }
                            const rejectError = new Error(`Refresh rejected: ${reason}`);
                            rejectError.code = 'REFRESH_REJECTED';
                            rejectError.reason = reason;
                            throw rejectError;
                        }
                        return isAck;
                    }
                    catch (e) {
                        if (e.code === 'LEASE_CLOSED' || e.code === 'REFRESH_REJECTED') {
                            throw e;
                        }
                        logger.debug('jwt.refresh.awaiter.retry_criteria_error', {
                            refreshRequestId,
                            error: e.message
                        });
                        return false;
                    }
                }, ACK_TIMEOUT_MS);
                try {
                    ackResult = await retryAckPromise;
                    logger.debug('jwt.refresh.timeout.retry_success', { requestId: refreshRequestId });
                }
                catch (retryError) {
                    if (retryError.code === 'LEASE_CLOSED' || retryError.code === 'REFRESH_REJECTED') {
                        logger.error('jwt.refresh.rejected.retry', {
                            reason: retryError.reason || 'unknown',
                            requestId: refreshRequestId,
                            action: 'fatal'
                        });
                        throw new Error(`Cannot refresh closed lease: ${retryError.reason || 'lease_closed'}`);
                    }
                    logger.error('jwt.refresh.timeout', {
                        error: retryError.message,
                        action: 'give_up',
                        requestId: refreshRequestId
                    });
                    throw new Error(`Refresh timeout after reconnect: ${retryError.message}`);
                }
            }
            const refusedAnswer = takeRefusedAnswer(refreshRequestId);
            if (refusedAnswer) {
                logger.warn('jwt.refresh.relay_address_refused', { requestId: refreshRequestId, error: refusedAnswer.message });
                this.emit('notice', { code: 'relay_address_refused', message: refusedAnswer.message });
                return null;
            }
            const { assignment: newAssignment, expMs } = readRefreshAssignment(refreshInstanceId);
            const newJwt = newAssignment.jwt;
            if (tunnelInstanceRef.tunnel) {
                tunnelInstanceRef.tunnel.jwt = newJwt;
                tunnelInstanceRef.tunnel.requestId = newAssignment.requestId;
                tunnelInstanceRef.tunnel.relayUrl = newAssignment.relayUrl;
                tunnelInstanceRef.tunnel.headers = {
                    'Authorization': `Bearer ${newJwt}`,
                    'X-Asyx-DeviceId': deviceIdRef,
                    'X-Asyx-RequestId': newAssignment.requestId
                };
                tunnelInstanceRef.tunnel.jwtMeta = { token: newJwt, expMs };
                if (tunnelInstanceRef.tunnel.ws && tunnelInstanceRef.tunnel.ws.readyState === 1) {
                    const prevJti = tunnelInstanceRef.tunnel.jwtMeta?.token
                        ? tunnelInstanceRef.tunnel._extractJti(tunnelInstanceRef.tunnel.jwtMeta.token)
                        : null;
                    try {
                        const reauthSuccess = await tunnelInstanceRef.tunnel.reauthInBand(newJwt, prevJti, 'timer');
                        if (reauthSuccess) {
                            logger.debug('jwt.refresh.success', { method: 'in_band', leaseId: newAssignment.leaseId });
                            return expMs;
                        }
                    }
                    catch (reauthError) {
                        logger.debug('jwt.reauth.exception', { error: reauthError.message });
                    }
                }
                logger.debug('jwt.refresh.reconnect', { leaseId: newAssignment.leaseId });
                const connected = await tunnelInstanceRef.tunnel.connectWithRenewedToken();
                if (!connected) {
                    logger.info('jwt.refresh.reconnect_pending', { leaseId: newAssignment.leaseId });
                    return expMs;
                }
            }
            logger.debug('jwt.refresh.success', { method: 'reconnect', leaseId: newAssignment.leaseId });
            return expMs;
        };
        const reopenRef = { fn: null };
        const cpSession = createControlPlaneSession({
            credentials,
            tunnelType: 'http',
            metadata: { baseClientId, localPort, secGroupSlug },
            logger,
            onRefreshLease: async () => {
                const r = await onRefreshLease();
                if (r) {
                    this.setState('renewed', { expMs: r });
                    this.setState('live');
                }
                return r;
            },
            onLeaseClosed: async () => {
                if (!reopenRef.fn)
                    throw new Error('reopen unavailable');
                return reopenRef.fn();
            },
            instanceIdRef,
            subscriptionReadyRef,
            getTunnel: () => tunnelInstanceRef.tunnel,
        });
        mqttClient = cpSession.mqttClient;
        this.mqttClient = mqttClient;
        cpSession.events.on('connected', (e) => this.emit('control-connected', e));
        cpSession.events.on('offline', (e) => this.emit('control-offline', e));
        let endOpen = () => { };
        const clockEnded = new Promise((_, reject) => { endOpen = reject; });
        clockEnded.catch(() => { });
        cpSession.events.on('fatal', (e) => {
            const error = clockErrorFor(e?.error);
            if (!error) {
                this.emit('control-fatal', e);
                return;
            }
            try {
                this.tunnel?.close();
            }
            catch { }
            this.setState('closed', { error });
            endOpen(error);
        });
        const transport = new MqttControlPlaneTransport(mqttClient);
        const core = new MqttCore(transport, { canPublish: () => true, canSubscribe: () => true });
        this.core = core;
        const isControlPlaneConnected = () => mqttClient.isOnline();
        const waitForControlPlane = () => {
            if (mqttClient.isOnline())
                return Promise.resolve();
            const start = steadyNow();
            return new Promise((resolve, reject) => {
                const interval = setInterval(() => {
                    if (mqttClient.isOnline()) {
                        clearInterval(interval);
                        resolve();
                    }
                    else if (steadyNow() - start >= CONTROL_PLANE_TIMEOUT_MS) {
                        clearInterval(interval);
                        reject(new Error('control_plane_timeout'));
                    }
                }, 250);
            });
        };
        const getLastMqttError = () => null;
        const getForceReconnect = () => async () => {
            if (!mqttClient.isOnline()) {
                await mqttClient.disconnect();
                await mqttClient.connect();
            }
        };
        try {
            await mqttClient.connect();
        }
        catch (e) {
            if (clockErrorFor(e))
                throw clockErrorFor(e);
            logger.error('mqtt.connect.failed', { error: e?.message || String(e) });
            throw new ConnectionError('control_plane_connect_failed', e?.message || String(e), { cause: e });
        }
        instanceIdRef.instanceId = mqttClient.getClientId();
        const instanceId = instanceIdRef.instanceId;
        logger.debug('cli.instance.registered', { instanceId, tunnelType: 'http', baseClientId });
        const evtWildcard = `asyx/tunnel/clients/${baseClientId}/evt/#`;
        const cmdOpenTopic = `asyx/tunnel/clients/${baseClientId}/cmd/open`;
        await Promise.race([core.subscribe(evtWildcard, 0), clockEnded]);
        subscriptionReadyRef.ready = true;
        const ingress = new MessageIngress({ maxAwaiters: 100, observability: process.env.ASYX_DEBUG === '1', logger, onObserve: this.opts.onObserve });
        ingress.setDispatcher(dispatchEvt);
        const { registerInstance, setExpectedRequestId } = await import('../state/instance-registry.js');
        const { setAssignment: setAssignmentFn, getAssignment: getAssignmentFn } = await import('../state/assignment.js');
        registerInstance(instanceId, {
            tunnelType: 'http',
            setAssignment: setAssignmentFn,
            getAssignment: getAssignmentFn,
            metadata: { baseClientId, localPort, secGroupSlug },
        });
        coordinatorCoreRef = core;
        coordinatorIngressRef = ingress;
        core.onMessage(async (m) => {
            try {
                await ingress.handleMessage(m);
            }
            catch (e) {
                let error;
                if (e && e.code === 'SETUP_REQUIRED')
                    error = new SetupRequiredError('setup_required', e.message, { cause: e });
                else if (e && e.name === 'RefusedError')
                    error = e;
                else if (e && typeof e.code === 'string' && e.code.startsWith('ERROR_'))
                    error = new RefusedError(e.code, e.message, { cause: e });
                else
                    error = new InternalError('unexpected', e?.message || String(e), { cause: e });
                try {
                    await core.end();
                }
                catch { }
                this.setState('closed', { error });
            }
        });
        let requestId = '';
        const { getOpenFields } = await import('../lib/open-fields.js');
        const openFields = getOpenFields(credentials.clientId);
        const openPayload = {
            instanceId,
            proto: 'http',
            localPort,
            clientId: credentials.clientId,
            tunnelSession: this.tunnelSession,
            ...openFields,
        };
        if (this.opts.replace === true)
            openPayload.replace = true;
        if (secGroupSlug)
            openPayload.secGroupSlug = secGroupSlug;
        const ACK_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_ACK_TIMEOUT_MS || '20000', 10);
        let assignment;
        try {
            const { openUntilFree } = await import('./in-use.js');
            const opened = await Promise.race([openUntilFree({
                    send: async (rid) => {
                        requestId = rid;
                        setExpectedRequestId(instanceId, rid);
                        await core.publish({ topic: cmdOpenTopic, payload: JSON.stringify({ requestId: rid, ...openPayload }), qos: 1, retain: false });
                        logger.info('cli.cmd.open.sent', { requestId: rid, instanceId, tunnelType: 'http' });
                        logger.info('cli.ack.wait.start', { requestId: rid });
                    },
                    wait: (rid) => waitForAssignment(rid, ACK_TIMEOUT_MS),
                    waitIfInUse: this.opts.waitIfInUse === true,
                    onWaiting: (info) => this.emit('notice', { code: 'address_in_use_waiting', ...info }),
                }), clockEnded]);
            assignment = opened.assignment;
            logger.info('cli.ack.wait.resolved', { requestId, instanceId, tunnelType: 'http' });
            logger.info('cli.assignment.received', { relayId: assignment.relayId, instanceId, tunnelType: 'http' });
            try {
                const { setAssignment } = await import('../state/assignment.js');
                const { clearExpectedRequestId } = await import('../state/instance-registry.js');
                setAssignment(instanceId, assignment);
                clearExpectedRequestId(instanceId);
            }
            catch { }
        }
        catch (error) {
            if (error?.code === 'computer_clock_wrong')
                throw error;
            logger.error('cli.ack.wait.failed', { error: error.message });
            try {
                const { clearExpectedRequestId } = await import('../state/instance-registry.js');
                clearExpectedRequestId(instanceId);
            }
            catch { }
            try {
                await core.end();
            }
            catch { }
            if (error?.code === 'address_in_use')
                throw error;
            if (error?.name === 'RefusedError')
                throw error;
            throw new ConnectionError('assignment_failed', error.message, { cause: error });
        }
        const { HttpTunnel } = await import('../tunnel/http-tunnel.js');
        reopenRef.fn = async () => {
            if (!this.reopenLimiter.allow()) {
                this.emit('reopen_refused', { code: 'reopen_limit', details: { limit: 3, windowMin: 10 } });
                throw new RefusedError('reopen_limit', 'reopened 3 times in 10 minutes', { details: { limit: 3, windowMin: 10 } });
            }
            const rid = randomUUID();
            setExpectedRequestId(instanceId, rid);
            await core.publish({ topic: cmdOpenTopic, payload: JSON.stringify(reopenPayload(openPayload, rid, null)), qos: 1, retain: false });
            let next;
            try {
                next = await waitForAssignment(rid, ACK_TIMEOUT_MS);
            }
            catch (e) {
                this.emit('reopen_refused', { code: e?.code || e?.reason || e?.data?.reason || 'refused', details: e?.details || e?.data || null });
                throw e;
            }
            const { setAssignment: setA } = await import('../state/assignment.js');
            setA(instanceId, next);
            let expMs = null;
            try {
                expMs = JSON.parse(Buffer.from(String(next.jwt || '').split('.')[1] || '', 'base64url').toString()).exp * 1000 || null;
            }
            catch {
                expMs = null;
            }
            const t = tunnelInstanceRef.tunnel;
            if (t) {
                t.jwt = next.jwt;
                t.requestId = next.requestId;
                t.relayUrl = next.relayUrl;
                t.headers = { 'Authorization': `Bearer ${next.jwt}`, 'X-Asyx-DeviceId': deviceIdRef, 'X-Asyx-RequestId': next.requestId };
                t.jwtMeta = { token: next.jwt, expMs };
                const connected = await t.connectWithRenewedToken();
                if (!connected)
                    logger.info('http.reopen.reconnect_pending', { leaseId: next.leaseId, relayId: next.relayId });
            }
            this.assignment = next;
            logger.info('http.reopen.ok', { leaseId: next.leaseId, relayId: next.relayId });
            this.emit('reopened', { leaseId: next.leaseId, relayId: next.relayId, publicPort: null });
            return { exp: expMs, leaseId: next.leaseId };
        };
        const tunnel = new HttpTunnel({
            relayUrl: assignment.relayUrl,
            jwt: assignment.jwt,
            deviceId: credentials.clientId,
            requestId: assignment.requestId,
            localPort,
            coordinatorCore: core,
            coordinatorIngress: ingress,
            isControlPlaneConnected,
            waitForControlPlane,
            getLastMqttError,
            getForceReconnect,
            controlPlaneTimeoutMs: CONTROL_PLANE_TIMEOUT_MS,
            secGroupSlug,
            instanceId,
            requestSink: this.opts.requestSink,
            log: adaptLogger(logger),
            onFatal: (code, details) => this.setState('closed', { error: details?.error ?? new ConnectionError(code, `http tunnel ended: ${code}`, { details: { exitCode: 1 } }) }),
            onNotice: (code, details) => this.emit('notice', { code, ...details }),
            onLeaseClosed: async () => {
                try {
                    await reopenRef.fn?.();
                    return true;
                }
                catch {
                    return false;
                }
            },
        });
        tunnelInstanceRef.tunnel = tunnel;
        this.tunnel = tunnel;
        try {
            await Promise.race([tunnel.open(), clockEnded]);
            scheduleInitialHttpRefresh(mqttClient, assignment, logger);
            logger.info('tunnel.active', { url: `http://localhost:${localPort}`, relayId: assignment.relayId, leaseMs: assignment.leaseMs });
        }
        catch (error) {
            const clockError = clockErrorFor(error);
            if (clockError) {
                try {
                    tunnel.close();
                }
                catch { }
                try {
                    await mqttClient.disconnect();
                }
                catch { }
                throw clockError;
            }
            logger.error('cli.tunnel.failed', { error: error.message });
            throw new ConnectionError('tunnel_connect_failed', error.message, { cause: error });
        }
        this.assignment = assignment;
        const info = { assignment, localPort, relayId: assignment.relayId, leaseMs: assignment.leaseMs, quickpassSlug: assignment.quickpassSlug };
        this.setState('live', info);
        return info;
    }
    attemptJwtRefresh() { return this.tunnel?.attemptJwtRefresh(); }
}
export function createHttpTunnel(opts) {
    return new HttpTunnelHandle(opts);
}
