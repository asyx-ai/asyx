import { randomUUID } from 'node:crypto';
import { ReopenLimiter, reopenPayload } from './reopen.js';
import { sayGoodbye } from './goodbye.js';
import { steadyNow, clockErrorFor } from '../lib/server-clock.js';
import { LifecycleEmitter } from '../lifecycle.js';
import { ConnectionError, SetupRequiredError, RefusedError, InternalError } from '../errors.js';
import { createControlPlaneSession } from '../control-plane/session.js';
import { publishRefreshRequestWithErrorHandling, jwtExpOf } from '../lib/refresh-helpers.js';
import { adaptLogger } from '../lib/adapt-logger.js';
const relayUnavailable = (message) => new ConnectionError('udp_relay_unavailable', message);
export class UdpTunnelHandle extends LifecycleEmitter {
    opts;
    tunnel = null;
    mqttClient = null;
    tunnelSession = randomUUID();
    reopenLimiter = new ReopenLimiter();
    core = null;
    assignment = null;
    constructor(o) {
        super();
        this.opts = { targetHost: '127.0.0.1', requestedExternalPort: null, ...o };
    }
    async goodbye(timeoutMs = 2000) {
        return sayGoodbye(this, timeoutMs);
    }
    async open() {
        const { credentials, targetPort, targetHost, requestedExternalPort, logger } = this.opts;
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
        const subscriptionReadyRef = { ready: false };
        let mqttClient;
        const onRefreshLease = async () => {
            if (!coordinatorCoreRef || !coordinatorIngressRef) {
                throw new Error('Coordinator not available for refresh');
            }
            const refreshInstanceId = mqttClient.getClientId();
            const { getAssignment, takeRefusedAnswer } = await import('../state/assignment.js');
            const { getOpenFields } = await import('../lib/open-fields.js');
            const currentAssignment = getAssignment(refreshInstanceId);
            if (!currentAssignment?.leaseId) {
                throw new Error(`No current assignment for refresh (instanceId: ${refreshInstanceId})`);
            }
            const refreshRequestId = `refresh-${randomUUID()}`;
            const openFields = getOpenFields(deviceIdRef);
            const refreshPayload = {
                requestId: refreshRequestId,
                instanceId: refreshInstanceId,
                refreshOf: currentAssignment.leaseId,
                proto: 'udp',
                protocol: 'udp',
                tunnelMode: 'udpWs-v1',
                targetHost,
                targetPort,
                clientId: deviceIdRef,
                ...openFields,
            };
            const cmdOpenTopic = `asyx/tunnel/clients/${deviceIdRef}/cmd/open`;
            const ACK_TIMEOUT_MS = parseInt(process.env.ASYX_CONTROL_PLANE_ACK_TIMEOUT_MS || '20000', 10);
            const ackPromise = coordinatorIngressRef.registerAwaiter((message) => {
                const parsed = message.payload;
                if (parsed && parsed.requestId === refreshRequestId && parsed.type === 'open_reject') {
                    const rejectError = new Error(`Refresh rejected: ${parsed.data?.reason || 'unknown'}`);
                    rejectError.code = 'REFRESH_REJECTED';
                    throw rejectError;
                }
                return !!parsed && parsed.type === 'open_ack' && parsed.requestId === refreshRequestId;
            }, ACK_TIMEOUT_MS);
            const publishSuccess = await publishRefreshRequestWithErrorHandling(coordinatorCoreRef, cmdOpenTopic, refreshPayload, refreshRequestId, logger);
            if (publishSuccess === false) {
                const bufferedError = new Error('Connection closed during refresh publish');
                bufferedError.code = 'ECONNRESET';
                throw bufferedError;
            }
            try {
                await ackPromise;
            }
            catch (error) {
                logger.warn('udp.refresh.failed', { error: error.message, requestId: refreshRequestId, action: 'non_fatal_continue' });
                return null;
            }
            const refusedAnswer = takeRefusedAnswer(refreshRequestId);
            if (refusedAnswer) {
                logger.warn('udp.refresh.relay_address_refused', { requestId: refreshRequestId, error: refusedAnswer.message });
                this.emit('notice', { code: 'relay_address_refused', message: refusedAnswer.message });
                return null;
            }
            const exp = jwtExpOf(getAssignment(refreshInstanceId)?.jwt);
            if (!exp) {
                logger.warn('udp.refresh.no_exp', { requestId: refreshRequestId });
                return null;
            }
            logger.debug('udp.refresh.success', { leaseId: currentAssignment.leaseId, expMs: exp * 1000, requestId: refreshRequestId });
            this.setState('renewed', { leaseId: currentAssignment.leaseId, expMs: exp * 1000 });
            this.setState('live');
            return exp * 1000;
        };
        const cpSession = createControlPlaneSession({
            credentials,
            tunnelType: 'udp',
            metadata: { baseClientId, targetPort, targetHost, requestedExternalPort },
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
            verboseRotationLogs: false,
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
        logger.debug('cli.instance.registered', { instanceId, tunnelType: 'udp', baseClientId });
        const evtWildcard = `asyx/tunnel/clients/${baseClientId}/evt/#`;
        const cmdOpenTopic = `asyx/tunnel/clients/${baseClientId}/cmd/open`;
        await Promise.race([core.subscribe(evtWildcard, 0), clockEnded]);
        subscriptionReadyRef.ready = true;
        const ingress = new MessageIngress({ maxAwaiters: 100, observability: process.env.ASYX_DEBUG === '1', logger, onObserve: this.opts.onObserve });
        ingress.setDispatcher(dispatchEvt);
        const { registerInstance, setExpectedRequestId } = await import('../state/instance-registry.js');
        const { setAssignment: setAssignmentFn, getAssignment: getAssignmentFn } = await import('../state/assignment.js');
        registerInstance(instanceId, {
            tunnelType: 'udp',
            setAssignment: setAssignmentFn,
            getAssignment: getAssignmentFn,
            metadata: { baseClientId, targetPort, targetHost, requestedExternalPort },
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
            protocol: 'udp',
            tunnelMode: 'udpWs-v1',
            port: targetPort,
            targetHost,
            targetPort,
            clientId: credentials.clientId,
            tenantId: 'tunnel',
            ...openFields,
        };
        if (this.opts.replace === true)
            openPayload.replace = true;
        if (requestedExternalPort !== null && requestedExternalPort !== undefined) {
            openPayload.externalPort = requestedExternalPort;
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
                        logger.info('cli.cmd.open.sent', { requestId: rid, instanceId, tunnelType: 'udp', protocol: 'udp', tunnelMode: 'udpWs-v1' });
                    },
                    wait: (rid) => waitForAssignment(rid, ACK_TIMEOUT_MS),
                    waitIfInUse: this.opts.waitIfInUse === true,
                    onWaiting: (info) => this.emit('notice', { code: 'address_in_use_waiting', ...info }),
                }), clockEnded]);
            assignment = opened.assignment;
            logger.info('cli.ack.wait.resolved', { requestId, instanceId, tunnelType: 'udp' });
            logger.info('cli.assignment.received', { relayId: assignment.relayId, leaseId: assignment.leaseId, instanceId, tunnelType: 'udp', publicPort: assignment.publicPort });
            if (!assignment.relayUrl)
                throw relayUnavailable('UDP_RELAY_UNAVAILABLE: Missing relayUrl in assignment');
            if (!assignment.tunnelMode || assignment.tunnelMode !== 'udpWs-v1') {
                throw relayUnavailable(`UDP_RELAY_UNAVAILABLE: Invalid tunnelMode in assignment: ${assignment.tunnelMode}, expected udpWs-v1`);
            }
            if (!assignment.protocol || assignment.protocol !== 'udp') {
                throw relayUnavailable(`UDP_RELAY_UNAVAILABLE: Invalid protocol in assignment: ${assignment.protocol}, expected udp`);
            }
            if (!assignment.relayId)
                throw relayUnavailable('UDP_RELAY_UNAVAILABLE: Missing relayId in assignment');
            if (!assignment.publicPort)
                throw relayUnavailable('UDP_RELAY_UNAVAILABLE: Missing publicPort in assignment');
            const assignmentJwt = assignment.assignmentJwt || assignment.jwt;
            if (!assignmentJwt)
                throw relayUnavailable('UDP_RELAY_UNAVAILABLE: Missing assignmentJwt in assignment');
            try {
                const { verifyAssignmentJWT } = await import('../lib/jwt-verifier.js');
                await verifyAssignmentJWT(assignmentJwt, { relayId: assignment.relayId, protocol: 'udp', tunnelMode: 'udpWs-v1', leaseId: assignment.leaseId });
                logger.debug('udp.assignment.jwt_verified', { relayId: assignment.relayId, leaseId: assignment.leaseId });
            }
            catch (jwtError) {
                if (clockErrorFor(jwtError))
                    throw clockErrorFor(jwtError);
                logger.error('udp.assignment.jwt_verification_failed', { error: jwtError.message, code: jwtError.code, relayId: assignment.relayId, leaseId: assignment.leaseId });
                throw relayUnavailable(`UDP_RELAY_UNAVAILABLE: JWT verification failed: ${jwtError.message}`);
            }
            try {
                const { setAssignment } = await import('../state/assignment.js');
                const { clearExpectedRequestId } = await import('../state/instance-registry.js');
                setAssignment(instanceId, assignment);
                clearExpectedRequestId(instanceId);
            }
            catch { }
            reassignSamePort = async () => {
                const { setAssignment: setA, getAssignment: getA } = await import('../state/assignment.js');
                const cur = getA(instanceIdRef.instanceId) || assignment;
                const rid = randomUUID();
                if (!this.reopenLimiter.allow()) {
                    this.emit('reopen_refused', { code: 'reopen_limit', details: { limit: 3, windowMin: 10 } });
                    throw new RefusedError('reopen_limit', 'reopened 3 times in 10 minutes', { details: { limit: 3, windowMin: 10 } });
                }
                const again = { ...reopenPayload(openPayload, rid, null), externalPort: cur.publicPort ?? assignment.publicPort };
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
                logger.info('udp.reassign.ok', { leaseId: next.leaseId, relayId: next.relayId, publicPort: next.publicPort });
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
            if (error?.code === 'computer_clock_wrong') {
                try {
                    await core.end();
                }
                catch { }
                throw error;
            }
            logger.error('cli.ack.wait.failed', { error: error.message, errorCode: error.code, instanceId, tunnelType: 'udp' });
            if (error.code === 'udp_relay_unavailable') {
                try {
                    await core.end();
                }
                catch { }
                throw error;
            }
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
        const { UdpTunnel } = await import('../tunnel/udp-tunnel.js');
        const { getAssignment: getStoredAssignment } = await import('../state/assignment.js');
        const tunnel = new UdpTunnel({
            reassign: reassignSamePort,
            relayUrl: assignment.relayUrl,
            jwt: assignment.assignmentJwt || assignment.jwt,
            getJwt: () => {
                const stored = instanceId ? getStoredAssignment(instanceId) : null;
                return stored?.assignmentJwt || stored?.jwt || null;
            },
            deviceId: credentials.clientId,
            requestId: assignment.requestId,
            targetHost,
            targetPort,
            leaseId: assignment.leaseId,
            relayId: assignment.relayId,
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
            const firstExp = jwtExpOf(assignment.assignmentJwt || assignment.jwt);
            if (mqttClient && firstExp && assignment.leaseId) {
                mqttClient.scheduleRefresh(firstExp * 1000, assignment.leaseId);
                logger.debug('udp.refresh.initial_scheduled', { expMs: firstExp * 1000, leaseId: assignment.leaseId });
            }
            logger.info('tunnel.active', { target: `udp://${targetHost}:${targetPort}`, relayId: assignment.relayId, leaseMs: assignment.leaseMs, publicPort: assignment.publicPort });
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
            if (error.code === 'UDP_RELAY_UNAVAILABLE')
                throw relayUnavailable(error.message);
            throw new ConnectionError('tunnel_connect_failed', error.message, { cause: error });
        }
        this.assignment = assignment;
        const info = { assignment, targetHost, targetPort, relayId: assignment.relayId, publicPort: assignment.publicPort, fqdn: assignment.fqdn, leaseMs: assignment.leaseMs };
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
export function createUdpTunnel(opts) {
    return new UdpTunnelHandle(opts);
}
