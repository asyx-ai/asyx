const instanceRegistry = new Map();
const requestIdToInstance = new Map();
export function registerInstance(instanceId, context) {
    if (!instanceId || typeof instanceId !== 'string') {
        throw new Error('instanceId must be a non-empty string');
    }
    instanceRegistry.set(instanceId, {
        instanceId,
        tunnelType: context.tunnelType || 'unknown',
        setAssignment: context.setAssignment,
        getAssignment: context.getAssignment,
        metadata: context.metadata || {}
    });
}
export function unregisterInstance(instanceId) {
    const context = instanceRegistry.get(instanceId);
    if (context?.expectedRequestId) {
        requestIdToInstance.delete(context.expectedRequestId);
    }
    instanceRegistry.delete(instanceId);
}
export function getInstance(instanceId) {
    return instanceRegistry.get(instanceId) ?? null;
}
export function getAllInstances() {
    return Array.from(instanceRegistry.values());
}
export function setExpectedRequestId(instanceId, requestId) {
    const context = instanceRegistry.get(instanceId);
    if (!context) {
        throw new Error(`Instance ${instanceId} not found in registry`);
    }
    if (context.expectedRequestId) {
        requestIdToInstance.delete(context.expectedRequestId);
    }
    context.expectedRequestId = requestId;
    requestIdToInstance.set(requestId, instanceId);
}
export function clearExpectedRequestId(instanceId) {
    const context = instanceRegistry.get(instanceId);
    if (context?.expectedRequestId) {
        requestIdToInstance.delete(context.expectedRequestId);
        context.expectedRequestId = undefined;
    }
}
export function resolveInstanceByRequestId(requestId) {
    return requestIdToInstance.get(requestId) ?? null;
}
export function clearAll() {
    instanceRegistry.clear();
    requestIdToInstance.clear();
}
