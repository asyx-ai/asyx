const assignmentByInstance = new Map();
const leaseToInstance = new Map();
const assignmentWaiters = new Map();
export function setAssignment(instanceId, assignment) {
    if (typeof instanceId !== 'string' && typeof instanceId === 'object' && instanceId !== null) {
        const legacyAssignment = instanceId;
        instanceId = 'legacy';
        assignment = legacyAssignment;
    }
    const assignmentData = {
        requestId: assignment.requestId,
        relayId: assignment.relayId,
        relayUrl: assignment.relayUrl,
        jwt: assignment.jwt,
        leaseMs: assignment.leaseMs,
        leaseId: assignment.leaseId,
        quickpassSlug: assignment.quickpassSlug || null,
        tcpAliasFqdn: assignment.tcpAliasFqdn || null,
        publicPort: assignment.publicPort || null,
        fqdn: assignment.fqdn || null,
        srvProvisioned: assignment.srvProvisioned === true,
        srvFqdn: assignment.srvFqdn || null,
        warnings: assignment.warnings || [],
        tunnelMode: assignment.tunnelMode || null,
        protocol: assignment.protocol || null,
        assignmentJwt: assignment.assignmentJwt || null,
        portMoved: assignment.portMoved || null,
        timestamp: Date.now(),
        lastRefreshMs: undefined,
        lastRefreshIso: undefined,
        lastRefreshDeltaMs: undefined
    };
    assignmentByInstance.set(instanceId, assignmentData);
    if (assignment.leaseId) {
        leaseToInstance.set(assignment.leaseId, instanceId);
    }
    if (assignment.requestId && assignmentWaiters.size > 0) {
        const waiters = assignmentWaiters.get(assignment.requestId);
        if (waiters && waiters.length) {
            assignmentWaiters.delete(assignment.requestId);
            for (const waiter of waiters) {
                clearTimeout(waiter.timer);
                try {
                    waiter.resolve({ ...assignmentData });
                }
                catch {
                }
            }
        }
    }
}
export function getAssignment(instanceId) {
    if (!instanceId) {
        if (assignmentByInstance.size === 1) {
            const [firstInstanceId] = assignmentByInstance.keys();
            const assignment = assignmentByInstance.get(firstInstanceId);
            return assignment ? { ...assignment } : null;
        }
        return null;
    }
    const assignment = assignmentByInstance.get(instanceId);
    return assignment ? { ...assignment } : null;
}
export function resolveInstanceByLease(leaseId) {
    return leaseToInstance.get(leaseId) ?? null;
}
export function clearAssignment(instanceId) {
    if (!instanceId) {
        assignmentByInstance.clear();
        leaseToInstance.clear();
    }
    else {
        const assignment = assignmentByInstance.get(instanceId);
        if (assignment?.leaseId) {
            leaseToInstance.delete(assignment.leaseId);
        }
        assignmentByInstance.delete(instanceId);
    }
    if (assignmentWaiters.size > 0) {
        for (const [, waiters] of assignmentWaiters) {
            for (const waiter of waiters) {
                clearTimeout(waiter.timer);
                try {
                    waiter.reject(new Error("Assignment cleared before completion"));
                }
                catch {
                }
            }
        }
        assignmentWaiters.clear();
    }
}
export function forgetInstanceAssignment(instanceId) {
    if (!instanceId)
        return;
    const assignment = assignmentByInstance.get(instanceId);
    if (!assignment)
        return;
    if (assignment.leaseId && leaseToInstance.get(assignment.leaseId) === instanceId) {
        leaseToInstance.delete(assignment.leaseId);
    }
    assignmentByInstance.delete(instanceId);
}
export function migrateInstanceAssignment({ oldId, newId, tunnel } = ({})) {
    const oldAssignment = oldId ? getAssignment(oldId) : null;
    const moved = !!(oldAssignment && newId && oldId !== newId);
    if (moved) {
        setAssignment(newId, oldAssignment);
        forgetInstanceAssignment(oldId);
    }
    if (tunnel) {
        tunnel.instanceId = newId;
    }
    return {
        moved,
        leaseId: oldAssignment?.leaseId || null,
        size: assignmentByInstance.size,
    };
}
export function readRefreshAssignment(instanceId) {
    const newAssignment = getAssignment(instanceId);
    if (!newAssignment) {
        throw new Error("No new assignment after refresh");
    }
    const parts = typeof newAssignment.jwt === 'string' ? newAssignment.jwt.split('.') : [];
    if (parts.length !== 3) {
        throw new Error("Invalid JWT format in new assignment");
    }
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    const expMs = payload.exp ? payload.exp * 1000 : null;
    if (!expMs) {
        throw new Error("No expiration in new JWT");
    }
    return { assignment: newAssignment, expMs };
}
export function hasAssignment(instanceId) {
    if (!instanceId) {
        return assignmentByInstance.size > 0;
    }
    return assignmentByInstance.has(instanceId);
}
export function waitForAssignment(requestId, timeoutMs = 10000) {
    if (!requestId) {
        return Promise.reject(new Error("waitForAssignment requires a requestId"));
    }
    for (const [instanceId, assignment] of assignmentByInstance) {
        if (assignment.requestId === requestId) {
            return Promise.resolve({ ...assignment });
        }
    }
    const refused = takeRefusedAnswer(requestId);
    if (refused)
        return Promise.reject(refused);
    return new Promise((resolve, reject) => {
        const entry = {
            resolve,
            reject,
            timer: setTimeout(() => {
                const queue = assignmentWaiters.get(requestId);
                if (queue) {
                    const idx = queue.indexOf(entry);
                    if (idx >= 0)
                        queue.splice(idx, 1);
                    if (queue.length === 0)
                        assignmentWaiters.delete(requestId);
                }
                reject(new Error(`Assignment ${requestId} not received within ${timeoutMs}ms`));
            }, timeoutMs),
        };
        const queue = assignmentWaiters.get(requestId);
        if (queue) {
            queue.push(entry);
        }
        else {
            assignmentWaiters.set(requestId, [entry]);
        }
    });
}
export function rejectAssignment(requestId, error) {
    const queue = assignmentWaiters.get(requestId);
    if (!queue || queue.length === 0)
        return false;
    assignmentWaiters.delete(requestId);
    for (const entry of queue) {
        clearTimeout(entry.timer);
        entry.reject(error);
    }
    return true;
}
const refusedAnswers = new Map();
const MAX_REFUSED_ANSWERS = 50;
export function refuseAssignment(requestId, error) {
    if (!requestId || rejectAssignment(requestId, error))
        return;
    refusedAnswers.set(requestId, error);
    if (refusedAnswers.size > MAX_REFUSED_ANSWERS)
        refusedAnswers.delete(refusedAnswers.keys().next().value);
}
export function takeRefusedAnswer(requestId) {
    const error = refusedAnswers.get(requestId) ?? null;
    refusedAnswers.delete(requestId);
    return error;
}
export function getAssignmentMetadata(instanceId) {
    const assignment = getAssignment(instanceId);
    if (!assignment)
        return null;
    return {
        requestId: assignment.requestId,
        relayId: assignment.relayId,
        relayUrl: assignment.relayUrl,
        leaseMs: assignment.leaseMs,
        leaseId: assignment.leaseId,
        timestamp: assignment.timestamp,
        lastRefreshIso: assignment.lastRefreshIso,
        lastRefreshDeltaMs: assignment.lastRefreshDeltaMs
    };
}
export function recordRefresh(instanceId, nowMs = Date.now()) {
    if (typeof instanceId === 'number') {
        nowMs = instanceId;
        instanceId = null;
    }
    const assignment = getAssignment(instanceId);
    if (!assignment)
        return 0;
    const prev = typeof assignment.lastRefreshMs === 'number' ? assignment.lastRefreshMs : assignment.timestamp;
    const delta = nowMs - prev;
    assignment.lastRefreshMs = nowMs;
    assignment.lastRefreshIso = new Date(nowMs).toISOString();
    assignment.lastRefreshDeltaMs = delta;
    if (instanceId) {
        assignmentByInstance.set(instanceId, assignment);
    }
    else {
        const [firstInstanceId] = assignmentByInstance.keys();
        if (firstInstanceId) {
            assignmentByInstance.set(firstInstanceId, assignment);
        }
    }
    return delta;
}
