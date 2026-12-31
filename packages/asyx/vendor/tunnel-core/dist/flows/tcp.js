import { randomUUID } from 'node:crypto';
import { ReopenLimiter, reopenPayload } from './reopen.js';
import { sayGoodbye } from './goodbye.js';
import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
import { LifecycleEmitter } from '../lifecycle.js';
import { ConnectionError, SetupRequiredError, RefusedError, InternalError } from '../errors.js';
import { createControlPlaneSession } from '../control-plane/session.js';
import { publishRefreshRequestWithErrorHandling } from '../lib/refresh-helpers.js';
import { adaptLogger } from '../lib/adapt-logger.js';
export class TcpTunnelHandle extends LifecycleEmitter {
    opts;
    tunnel = null;
    mqttClient = null;
    tunnelSession = randomUUID();
    reopenLimiter = new ReopenLimiter();
    core = null;
    assignment = null;
    constructor(o) {
        super();
        this.opts = { serviceName: null, kind: null, requestedExternalPort: null, ...o };
    }
    async goodbye(timeoutMs = 2000) {
        return sayGoodbye(this, timeoutMs);
    }
    async open() {
        const { credentials, localPort, target, serviceName, kind, requestedExternalPort, logger } = this.opts;
        this.setState('opening');
        const { MqttCore } = await import('@asyx/mqtt-core');
        const { waitForAssignment } = await import('../state/assignment.js');
        const { MqttControlPlaneTransport } = await import('../control-plane/MqttControlPlaneTransport.js');
        const { MessageIngress } = await import('../mqtt/ingress.js');
        const { dispatch: dispatchEvt } = await import('../mqtt/events/index.js');
        const CONTROL_PLANE_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_TIMEOUT_MS || '60000', 10);
        const baseClientId = credentials.clientId;
        const instanceIdRef = { instanceId: null };
        let coordinatorCoreRef = null;
        let coordinatorIngressRef = null;
        const deviceIdRef = credentials.clientId;
        const localPortRef = localPort;
        const subscriptionReadyRef = { ready: false };
        let mqttClient;
        const onRefreshLease = async () => {
            if (!coordinatorCoreRef || !coordinatorIngressRef) {
                throw new Error("Coordinator not available for refresh");
            }
            const refreshInstanceId = mqttClient.getClientId();
            const { getAssignment, takeRefusedAnswer } = await import('../state/assignment.js');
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
                proto: 'tcp',
                localPort: localPortRef,
                clientId: deviceIdRef,
                ...openFields
            };
            const ackTopic = `asyx/tunnel/clients/${deviceIdRef}/evt/ack`;
            const cancelled = coordinatorIngressRef.cancelAwaitersByCriteria((awaiter) => {
                try {
                    const testMessage = {
                        topic: ackTopic,
                        payload: { type: 'open_ack', requestId: 'test' }
                    };
                    return awaiter.criteria(testMessage);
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
                tunnelType: 'tcp',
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
                    logger.warn('tcp.refresh.rejected', {
                        reason: error.reason || 'unknown',
                        requestId: refreshRequestId,
                        action: 'non_fatal_continue'
                    });
                    return null;
                }
                logger.warn('tcp.refresh.timeout', {
                    error: error.message,
                    requestId: refreshRequestId,
                    action: 'non_fatal_continue'
                });
                return null;
            }
            const refusedAnswer = takeRefusedAnswer(refreshRequestId);
            if (refusedAnswer) {
                logger.warn('tcp.refresh.relay_address_refused', { requestId: refreshRequestId, error: refusedAnswer.message });
                this.emit('notice', { code: 'relay_address_refused', message: refusedAnswer.message });
                return null;
            }
            const newAssignment = getAssignment(refreshInstanceId);
            if (!newAssignment) {
                logger.warn('tcp.refresh.no_assignment', { requestId: refreshRequestId });
                return null;
            }
            const newJwt = newAssignment.jwt;
            const parts = newJwt.split('.');
            if (parts.length !== 3) {
                logger.warn('tcp.refresh.invalid_jwt', { requestId: refreshRequestId });
                return null;
            }
            const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
            const expMs = payload.exp ? payload.exp * 1000 : null;
            if (!expMs) {
                logger.warn('tcp.refresh.no_exp', { requestId: refreshRequestId });
                return null;
            }
            logger.debug('tcp.refresh.success', {
                leaseId: newAssignment.leaseId,
                expMs,
                requestId: refreshRequestId
            });
            this.setState('renewed', { leaseId: newAssignment.leaseId, expMs });
            this.setState('live');
            return expMs;
        };
        const cpSession = createControlPlaneSession({
            credentials,
            tunnelType: 'tcp',
            metadata: { baseClientId, localPort, serviceName, kind, requestedExternalPort },
            logger,
            onRefreshLease,
            onLeaseClosed: async () => {
                const ok = await this.tunnel?.reopenAfterLeaseClosed?.();
                if (!ok)
                    throw new Error('reopen refused');
                const { getAssignment: getA } = await import('../state/assignment.js');
                const a = getA(instanceIdRef.instanceId);
                let exp = null;
                try {
                    exp = JSON.parse(Buffer.from(String(a?.jwt || '').split('.')[1] || '', 'base64url').toString()).exp * 1000 || null;
                }
                catch {
                    exp = null;
                }
                return a?.leaseId ? { exp, leaseId: a.leaseId } : null;
            },
            instanceIdRef,
            subscriptionReadyRef,
            trackSubscriptionReady: false,
            reportOffline: false,
        });
        mqttClient = cpSession.mqttClient;
        this.mqttClient = mqttClient;
        cpSession.events.on('connected', (e) => this.emit('control-connected', e));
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
        logger.debug('cli.instance.registered', { instanceId, tunnelType: 'tcp', baseClientId });
        const evtWildcard = `asyx/tunnel/clients/${baseClientId}/evt/#`;
        const cmdOpenTopic = `asyx/tunnel/clients/${baseClientId}/cmd/open`;
        await Promise.race([core.subscribe(evtWildcard, 0), clockEnded]);
        const ingress = new MessageIngress({ maxAwaiters: 100, observability: process.env.ASYX_DEBUG === '1', logger, onObserve: this.opts.onObserve });
        ingress.setDispatcher(dispatchEvt);
        const { registerInstance, setExpectedRequestId } = await import('../state/instance-registry.js');
        const { setAssignment: setAssignmentFn, getAssignment: getAssignmentFn } = await import('../state/assignment.js');
        registerInstance(instanceId, {
            tunnelType: 'tcp',
            setAssignment: setAssignmentFn,
            getAssignment: getAssignmentFn,
            metadata: { baseClientId, localPort, serviceName, kind, requestedExternalPort },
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
            tunnelSession: this.tunnelSession,
            proto: 'tcp',
            target,
            clientId: credentials.clientId,
            ...openFields,
        };
        if (this.opts.replace === true)
            openPayload.replace = true;
        openPayload.opts = { preferredPort: null };
        if (serviceName)
            openPayload.opts.name = serviceName;
        if (kind)
            openPayload.opts.kind = kind;
        if (requestedExternalPort !== null && requestedExternalPort !== undefined) {
            openPayload.opts.requestedExternalPort = requestedExternalPort;
        }
        const ACK_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_ACK_TIMEOUT_MS || '20000', 10);
        let assignment;
        let reassignSamePort;
        try {
            const { openUntilFree } = await import('./in-use.js');
            const opened = await Promise.race([openUntilFree({
                    send: async (rid) => {
                        requestId = rid;
                        setExpectedRequestId(instanceId, rid);
                        await core.publish({ topic: cmdOpenTopic, payload: JSON.stringify({ requestId: rid, ...openPayload }), qos: 1, retain: false });
                        logger.info('cli.cmd.open.sent', { requestId: rid, instanceId, tunnelType: 'tcp', protocol: 'tcp', target });
                    },
                    wait: (rid) => waitForAssignment(rid, ACK_TIMEOUT_MS),
                    waitIfInUse: this.opts.waitIfInUse === true,
                    onWaiting: (info) => this.emit('notice', { code: 'address_in_use_waiting', ...info }),
                }), clockEnded]);
            assignment = opened.assignment;
            logger.info('cli.ack.wait.resolved', { requestId, instanceId, tunnelType: 'tcp' });
            logger.info('cli.assignment.received', { relayId: assignment.relayId, leaseId: assignment.leaseId, instanceId, tunnelType: 'tcp', tcpAliasFqdn: assignment.tcpAliasFqdn, publicPort: assignment.publicPort });
            try {
                const { setAssignment } = await import('../state/assignment.js');
                const { clearExpectedRequestId } = await import('../state/instance-registry.js');
                setAssignment(instanceId, assignment);
                clearExpectedRequestId(instanceId);
            }
            catch { }
            const warnings = assignment.warnings || [];
            const aliasRequestedButFailed = warnings.includes('TCP_ALIAS_UNAVAILABLE') || warnings.some((w) => w.code === 'TCP_ALIAS_UNAVAILABLE');
            if (aliasRequestedButFailed) {
                logger.warn('tcp.alias.unavailable', { requestId, fqdn: assignment.fqdn, publicPort: assignment.publicPort });
            }
            const tcpAliasFqdn = assignment.tcpAliasFqdn;
            this.emit('assigned', {
                tcpAliasFqdn,
                srvProvisioned: assignment.srvProvisioned === true,
                srvFqdn: assignment.srvFqdn || null,
                fqdn: assignment.fqdn,
                publicPort: assignment.publicPort,
                aliasRequestedButFailed,
                portMoved: assignment.portMoved || null,
            });
            if (tcpAliasFqdn) {
                logger.debug('tcp.alias.ready', { requestId, tcpAliasFqdn, fqdn: assignment.fqdn, publicPort: assignment.publicPort });
            }
            reassignSamePort = async () => {
                const { setAssignment: setA, getAssignment: getA } = await import('../state/assignment.js');
                const cur = getA(instanceIdRef.instanceId) || assignment;
                const rid = randomUUID();
                if (!this.reopenLimiter.allow()) {
                    this.emit('reopen_refused', { code: 'reopen_limit', details: { limit: 3, windowMin: 10 } });
                    throw new RefusedError('reopen_limit', 'reopened 3 times in 10 minutes', { details: { limit: 3, windowMin: 10 } });
                }
                const again = reopenPayload(openPayload, rid, cur.publicPort ?? assignment.publicPort);
                setExpectedRequestId(instanceIdRef.instanceId, rid);
                await core.publish({ topic: cmdOpenTopic, payload: JSON.stringify(again), qos: 1, retain: false });
                let next;
                try {
                    next = await waitForAssignment(rid, ACK_TIMEOUT_MS);
                }
                catch (e) {
                    this.emit('reopen_refused', { code: e?.code || e?.reason || e?.data?.reason || 'refused', details: e?.details || e?.data || null });
                    throw e;
                }
                setA(instanceIdRef.instanceId, next);
                this.assignment = { ...(this.assignment || {}), ...next };
                logger.info('tcp.reassign.ok', { leaseId: next.leaseId, relayId: next.relayId, publicPort: next.publicPort });
                this.emit('reopened', { leaseId: next.leaseId, relayId: next.relayId, publicPort: next.publicPort });
                return { relayUrl: next.relayUrl, jwt: next.jwt, leaseId: next.leaseId, relayId: next.relayId };
            };
        }
        catch (error) {
            if (error?.code === 'address_in_use') {
                try {
                    await core.end();
                }
                catch { }
                throw error;
            }
            if (error?.code === 'computer_clock_wrong')
                throw error;
            const errorCode = error.code || error.reason || error.data?.reason;
            const lc = String(errorCode || '').toLowerCase();
            const refused = (code, details, logMsg) => {
                logger.error(logMsg, { error: error.message, ...details });
                return new RefusedError(code, error.message, { cause: error, details });
            };
            let refusal = null;
            if (lc === 'tcp_port_out_of_block') {
                refusal = refused('tcp_port_out_of_block', {
                    requestedPort: error.requestedPort || error.data?.requestedPort || requestedExternalPort || 'X',
                    blockStart: error.blockStart || error.data?.blockStart || 'A',
                    blockEnd: error.blockEnd || error.data?.blockEnd || 'B',
                }, 'cli.tcp.error.port_out_of_block');
            }
            else if (lc === 'tcp_port_already_in_use') {
                refusal = refused('tcp_port_already_in_use', {
                    requestedPort: error.requestedPort || error.data?.requestedPort || requestedExternalPort || 'X',
                }, 'cli.tcp.error.port_already_in_use');
            }
            else if (lc === 'tcp_port_block_exhausted_for_tenant' || lc === 'tcp_port_block_exhausted') {
                refusal = refused(lc, {
                    blockStart: error.blockStart || error.data?.blockStart || 'A',
                    blockEnd: error.blockEnd || error.data?.blockEnd || 'B',
                }, 'cli.tcp.error.block_exhausted');
            }
            else if (lc === 'tcp_port_capacity_exhausted') {
                refusal = refused('tcp_port_capacity_exhausted', {}, 'cli.tcp.error.capacity_exhausted');
            }
            else if (lc === 'tenant_tcp_lease_limit_reached') {
                refusal = refused('tenant_tcp_lease_limit_reached', { relayId: error.relayId || error.data?.relayId || 'unknown' }, 'cli.tcp.error.lease_limit');
            }
            if (refusal) {
                try {
                    await core.end();
                }
                catch { }
                throw refusal;
            }
            logger.error('cli.ack.wait.failed', { error: error.message, errorCode, instanceId, tunnelType: 'tcp' });
            try {
                const { clearExpectedRequestId } = await import('../state/instance-registry.js');
                clearExpectedRequestId(instanceId);
            }
            catch { }
            try {
                await core.end();
            }
            catch { }
            if (error?.name === 'RefusedError')
                throw error;
            throw new ConnectionError('assignment_failed', error.message, { cause: error });
        }
        const { TcpTunnel } = await import('../tunnel/tcp-tunnel.js');
        const { getAssignment: getStoredAssignment } = await import('../state/assignment.js');
        const tunnel = new TcpTunnel({
            relayUrl: assignment.relayUrl,
            jwt: assignment.jwt,
            getJwt: () => (mqttClient ? getStoredAssignment(mqttClient.getClientId())?.jwt : null) || null,
            reassign: reassignSamePort,
            deviceId: credentials.clientId,
            requestId: assignment.requestId,
            localPort,
            leaseId: assignment.leaseId,
            coordinatorCore: core,
            coordinatorIngress: ingress,
            isControlPlaneConnected,
            waitForControlPlane,
            getLastMqttError,
            getForceReconnect,
            controlPlaneTimeoutMs: CONTROL_PLANE_TIMEOUT_MS,
            log: adaptLogger(logger),
            exit: (code, clockError) => this.setState('closed', { error: clockError ?? new ConnectionError('tunnel_ended', `tunnel ended (exit code ${code})`, { details: { exitCode: code } }) }),
        });
        this.tunnel = tunnel;
        try {
            await Promise.race([tunnel.open(), clockEnded]);
            scheduleInitialTcpRefresh(mqttClient, assignment, logger);
            logger.info('tunnel.active', { target: `tcp://127.0.0.1:${localPort}`, relayId: assignment.relayId, leaseMs: assignment.leaseMs });
        }
        catch (error) {
            const clockError = clockErrorFor(error);
            logger[clockError ? 'debug' : 'error']('tunnel.open.failed', { error: error.message });
            try {
                tunnel.close();
            }
            catch (e) {
                logger.debug('tunnel.close.error', { error: e.message });
            }
            try {
                await mqttClient.disconnect();
            }
            catch (e) {
                logger.debug('mqtt.control_plane.disconnect.error', { error: e.message });
            }
            if (clockError)
                throw clockError;
            throw new ConnectionError('tunnel_connect_failed', error.message, { cause: error });
        }
        this.assignment = assignment;
        const info = { assignment, localPort, relayId: assignment.relayId, publicPort: assignment.publicPort, fqdn: assignment.fqdn, leaseMs: assignment.leaseMs };
        this.setState('live', info);
        return info;
    }
    async close() {
        try {
            await this.goodbye(2000);
        }
        catch { }
        try {
            this.tunnel?.close();
        }
        finally {
            await this.mqttClient?.disconnect();
        }
    }
}
export function scheduleInitialTcpRefresh(mqttClient, assignment, logger) {
    if (mqttClient && assignment.jwt && assignment.leaseId) {
        try {
            const parts = assignment.jwt.split('.');
            if (parts.length === 3) {
                const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
                const expMs = payload.exp ? payload.exp * 1000 : null;
                if (expMs) {
                    mqttClient.scheduleRefresh(expMs, assignment.leaseId);
                    logger.debug('tcp.refresh.initial_scheduled', { expMs, leaseId: assignment.leaseId });
                }
                else {
                    logger.warn('tcp.refresh.initial_failed', { reason: 'no_exp_in_jwt' });
                }
            }
            else {
                logger.warn('tcp.refresh.initial_failed', { reason: 'invalid_jwt_format' });
            }
        }
        catch (error) {
            logger.warn('tcp.refresh.initial_failed', { reason: 'jwt_decode_error', error: error.message });
        }
    }
}
export function createTcpTunnel(opts) {
    return new TcpTunnelHandle(opts);
}
