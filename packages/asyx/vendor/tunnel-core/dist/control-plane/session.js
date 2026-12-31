import { EventEmitter } from 'node:events';
import { MqttControlPlaneClient } from './MqttControlPlaneClient.js';
import { clockErrorFor } from '../lib/server-clock.js';
import { connectionTls } from '../keys.js';
class SessionEvents extends EventEmitter {
    emit(name, ...args) {
        if (name === 'error')
            throw new TypeError("control-plane session never emits 'error'; listen for 'fatal'");
        return super.emit(name, ...args);
    }
}
export function createControlPlaneSession(o) {
    const { credentials, tunnelType, metadata, logger, onRefreshLease, onLeaseClosed, getTunnel = () => null, trackSubscriptionReady = true, reportOffline = true, verboseRotationLogs = true, keepaliveSec = parseInt(process.env.ASYX_CONTROL_PLANE_KEEPALIVE_SEC || '60', 10), mode = process.env.ASYX_MQTT_CLIENTID_MODE === 'legacy' ? 'legacy' : 'unique', } = o;
    const events = new SessionEvents();
    const baseClientId = credentials.clientId;
    const instanceIdRef = o.instanceIdRef || { instanceId: null };
    const subscriptionReadyRef = o.subscriptionReadyRef || { ready: false };
    const callbacks = {
        onConnected: async () => {
            const newClientId = mqttClient.getClientId();
            logger.debug('mqtt.control_plane.connected', { clientId: newClientId });
            if (instanceIdRef.instanceId && newClientId !== instanceIdRef.instanceId) {
                const oldInstanceId = instanceIdRef.instanceId;
                logger.debug('cli.instance.clientid_rotated', { oldInstanceId, newInstanceId: newClientId, tunnelType });
                const { unregisterInstance, registerInstance, getInstance, setExpectedRequestId } = await import('../state/instance-registry.js');
                const { setAssignment, getAssignment, migrateInstanceAssignment } = await import('../state/assignment.js');
                const oldContext = getInstance(oldInstanceId);
                if (oldContext) {
                    const preservedRequestId = oldContext.expectedRequestId;
                    registerInstance(newClientId, { tunnelType, setAssignment, getAssignment, metadata: oldContext.metadata || metadata });
                    if (preservedRequestId) {
                        setExpectedRequestId(newClientId, preservedRequestId);
                        if (verboseRotationLogs) {
                            logger.debug('cli.instance.expected_requestid_migrated', { oldInstanceId, newInstanceId: newClientId, requestId: preservedRequestId, tunnelType });
                        }
                    }
                    unregisterInstance(oldInstanceId);
                    const migration = migrateInstanceAssignment(tunnelType === 'http'
                        ? { oldId: oldInstanceId, newId: newClientId, tunnel: getTunnel() }
                        : { oldId: oldInstanceId, newId: newClientId });
                    if (migration.moved) {
                        logger.debug('cli.instance.assignment_migrated', { oldInstanceId, newInstanceId: newClientId, leaseId: migration.leaseId, tunnelType, assignmentCount: migration.size });
                    }
                    if (verboseRotationLogs)
                        logger.debug('cli.instance.reregistered', { oldInstanceId, newInstanceId: newClientId, tunnelType });
                }
                instanceIdRef.instanceId = newClientId;
            }
            events.emit('connected', { clientId: newClientId });
            const evtWildcard = `asyx/tunnel/clients/${baseClientId}/evt/#`;
            if (trackSubscriptionReady)
                subscriptionReadyRef.ready = false;
            try {
                await mqttClient.subscribe(evtWildcard, 0);
                logger.debug('mqtt.control_plane.resubscribed', { topic: evtWildcard });
                if (trackSubscriptionReady)
                    subscriptionReadyRef.ready = true;
            }
            catch (e) {
                logger.debug('mqtt.control_plane.resubscribe.failed', { error: e?.message || String(e) });
                if (trackSubscriptionReady)
                    subscriptionReadyRef.ready = true;
            }
        },
        onFatalError: (reason, err) => {
            const say = clockErrorFor(err) ? 'debug' : 'error';
            logger[say]('mqtt.control_plane.fatal', { reason, error: err?.message || String(err) });
            events.emit('fatal', { reason, error: err });
        },
        onRefreshLease: onRefreshLease,
        onLeaseClosed,
    };
    if (reportOffline) {
        callbacks.onOffline = (reason) => {
            logger.debug('mqtt.control_plane.disconnected', { reason, clientId: mqttClient.getClientId() });
            events.emit('offline', { reason });
            subscriptionReadyRef.ready = false;
        };
    }
    const mqttClient = new MqttControlPlaneClient({
        url: `mqtts://${credentials.endpoint}:443`,
        baseClientId,
        mqttOptions: {
            protocol: 'mqtts',
            port: 443,
            ...connectionTls(credentials),
            rejectUnauthorized: true,
            keepalive: keepaliveSec,
            connectTimeout: 8000,
            ALPNProtocols: ['x-amzn-mqtt-ca'],
        },
        mode,
        logger,
        ...callbacks,
    });
    return { mqttClient, events, baseClientId, instanceIdRef, subscriptionReadyRef };
}
