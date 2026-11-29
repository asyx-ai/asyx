import { parseAny, getHandler } from "./handlers.js";
import { getInstance, getAllInstances, resolveInstanceByRequestId } from "../../state/instance-registry.js";
import { resolveInstanceByLease, getAssignment } from "../../state/assignment.js";
import logger from "../../lib/logger.js";
let unmatchedEventLogged = false;
export async function dispatch(parsedMessage) {
    const payload = parsedMessage.payload;
    if (!payload)
        return;
    const evt = payload;
    if (!evt.type)
        return;
    const instanceId = evt.instanceId || evt.data?.instanceId || null;
    const leaseId = evt.correlationId || evt.data?.leaseId || evt.data?.assignment?.leaseId || null;
    let targetInstanceId = null;
    let instanceContext = null;
    if (instanceId) {
        instanceContext = getInstance(instanceId);
        if (instanceContext) {
            targetInstanceId = instanceId;
        }
        else {
            if (leaseId) {
                const resolvedInstanceId = resolveInstanceByLease(leaseId);
                if (resolvedInstanceId) {
                    instanceContext = getInstance(resolvedInstanceId);
                    if (instanceContext) {
                        targetInstanceId = resolvedInstanceId;
                        logger.debug('evt.routed.leaseid_fallback', {
                            unknownInstanceId: instanceId,
                            resolvedInstanceId,
                            leaseId,
                            eventType: evt.type,
                            requestId: evt.requestId,
                            note: 'Unknown instanceId; routed via leaseId (likely rotated clientId)'
                        });
                    }
                }
            }
            if (!targetInstanceId && evt.requestId) {
                const preAssignmentInstanceId = resolveInstanceByRequestId(evt.requestId);
                if (preAssignmentInstanceId) {
                    instanceContext = getInstance(preAssignmentInstanceId);
                    if (instanceContext) {
                        targetInstanceId = preAssignmentInstanceId;
                        logger.debug('evt.routed.requestid_fallback_unknown_instance', {
                            unknownInstanceId: instanceId,
                            resolvedInstanceId: targetInstanceId,
                            requestId: evt.requestId,
                            leaseId,
                            eventType: evt.type,
                            note: 'Unknown instanceId; routed via requestId (initial connection or rotated clientId)'
                        });
                    }
                }
            }
            if (!targetInstanceId) {
                logger.debug('evt.instance.unknown', {
                    instanceId,
                    leaseId,
                    eventType: evt.type,
                    requestId: evt.requestId,
                    note: 'Event dropped - unknown instanceId and all fallbacks failed'
                });
                return;
            }
        }
    }
    if (leaseId && !targetInstanceId) {
        const resolvedInstanceId = resolveInstanceByLease(leaseId);
        if (resolvedInstanceId) {
            instanceContext = getInstance(resolvedInstanceId);
            if (instanceContext) {
                targetInstanceId = resolvedInstanceId;
            }
        }
    }
    if (instanceId && leaseId && targetInstanceId) {
        const leaseResolvedInstanceId = resolveInstanceByLease(leaseId);
        if (leaseResolvedInstanceId && leaseResolvedInstanceId !== instanceId) {
            logger.warn('evt.instance.lease_mismatch', {
                instanceId,
                leaseId,
                leaseResolvedInstanceId,
                preferredInstanceId: instanceId,
                eventType: evt.type,
                requestId: evt.requestId
            });
        }
    }
    if (!targetInstanceId) {
        const allInstances = getAllInstances();
        if (evt.requestId) {
            const preAssignmentInstanceId = resolveInstanceByRequestId(evt.requestId);
            if (preAssignmentInstanceId) {
                instanceContext = getInstance(preAssignmentInstanceId);
                if (instanceContext) {
                    targetInstanceId = preAssignmentInstanceId;
                    logger.debug('evt.routed.pre_assignment_requestid', {
                        instanceId: targetInstanceId,
                        eventType: evt.type,
                        requestId: evt.requestId,
                        note: 'No instanceId in event; routed by pre-assignment requestId (backcompat)'
                    });
                }
            }
        }
        if (!targetInstanceId && evt.requestId && allInstances.length > 0) {
            for (const inst of allInstances) {
                const assignment = getAssignment(inst.instanceId);
                if (assignment && assignment.requestId === evt.requestId) {
                    instanceContext = inst;
                    targetInstanceId = inst.instanceId;
                    logger.debug('evt.routed.requestid_match', {
                        instanceId: targetInstanceId,
                        eventType: evt.type,
                        requestId: evt.requestId,
                        note: 'No instanceId in event; routed by requestId match in assignment (backcompat)'
                    });
                    break;
                }
            }
        }
        if (!targetInstanceId && allInstances.length === 1) {
            instanceContext = allInstances[0];
            targetInstanceId = instanceContext.instanceId;
            logger.debug('evt.routed.single_instance_fallback', {
                instanceId: targetInstanceId,
                eventType: evt.type,
                requestId: evt.requestId,
                note: 'No instanceId in event; routed to single registered instance (backcompat)'
            });
        }
        if (!targetInstanceId) {
            if (!unmatchedEventLogged) {
                logger.warn('evt.unmatched', {
                    instanceId,
                    leaseId,
                    eventType: evt.type,
                    requestId: evt.requestId,
                    registeredInstances: allInstances.length,
                    note: 'Event dropped - no matching instance. This may be normal for late/unknown events.'
                });
                unmatchedEventLogged = true;
                const timeoutHandle = setTimeout(() => { unmatchedEventLogged = false; }, 60000);
                if (process.env.JEST_WORKER_ID !== undefined || process.env.NODE_ENV === 'test') {
                    timeoutHandle.unref();
                }
            }
            return;
        }
    }
    evt._instanceId = targetInstanceId;
    evt._instanceContext = instanceContext;
    const handler = getHandler(evt.type);
    if (!handler)
        return;
    return handler(evt);
}
