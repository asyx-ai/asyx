export async function publishRefreshRequestWithErrorHandling(coordinatorCore, topic, payload, refreshRequestId, logger) {
    try {
        await coordinatorCore.publish({
            topic,
            payload: JSON.stringify(payload),
            qos: 1,
            retain: false
        });
        logger.debug('jwt.refresh.request.sent', { refreshRequestId });
        return true;
    }
    catch (caught) {
        const publishError = caught;
        const isConnectionError = publishError?.code === 'ECONNRESET' ||
            publishError?.errno === -54 ||
            publishError?.message?.includes('ECONNRESET') ||
            publishError?.message?.includes('Connection closed') ||
            publishError?.message?.includes('connection closed');
        if (isConnectionError) {
            logger.debug('jwt.refresh.publish.econnreset', {
                refreshRequestId,
                error: publishError?.message || String(publishError),
                code: publishError?.code,
                action: 'buffered_for_retry'
            });
            return false;
        }
        logger.error('jwt.refresh.publish.error', {
            refreshRequestId,
            error: publishError?.message || String(publishError),
            code: publishError?.code
        });
        throw caught;
    }
}
export function jwtExpOf(jwt) {
    try {
        const part = String(jwt).split('.')[1];
        const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        return typeof payload.exp === 'number' ? payload.exp : null;
    }
    catch {
        return null;
    }
}
