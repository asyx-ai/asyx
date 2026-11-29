export class AwaiterMap {
    constructor(maxSize = 100, logger = null) {
        this.maxSize = maxSize;
        this.awaiters = new Map();
        this.nextId = 1;
        this.logger = logger;
    }
    register(criteria, timeoutMs = 5000) {
        if (this.awaiters.size >= this.maxSize) {
            throw new Error(`AwaiterMap is at capacity (${this.maxSize}). Cannot register more awaiters.`);
        }
        const id = this.nextId++;
        const awaiter = {
            id,
            criteria,
            timeoutMs,
            resolve: null,
            reject: null,
            timeoutId: null,
            createdAt: Date.now()
        };
        const promise = new Promise((resolve, reject) => {
            awaiter.resolve = resolve;
            awaiter.reject = reject;
        });
        awaiter.timeoutId = setTimeout(() => {
            this.awaiters.delete(id);
            awaiter.reject(new Error(`Awaiter ${id} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        this.awaiters.set(id, awaiter);
        return promise;
    }
    processMessage(message) {
        let resolved = false;
        const isOpenAck = message.payload?.type === 'open_ack';
        const requestId = message.payload?.requestId;
        if (isOpenAck && requestId) {
            if (this.logger) {
                this.logger.debug('awaiter.open_ack.received', {
                    requestId,
                    topic: message.topic,
                    pendingAwaiters: this.awaiters.size,
                    awaiterIds: Array.from(this.awaiters.keys())
                });
            }
        }
        for (const [id, awaiter] of this.awaiters) {
            try {
                const matched = awaiter.criteria(message);
                if (isOpenAck && requestId) {
                    if (this.logger) {
                        this.logger.debug('awaiter.open_ack.checked', {
                            requestId,
                            awaiterId: id,
                            matched,
                            topic: message.topic
                        });
                    }
                }
                if (matched) {
                    clearTimeout(awaiter.timeoutId);
                    this.awaiters.delete(id);
                    awaiter.resolve(message);
                    resolved = true;
                    if (isOpenAck && requestId) {
                        if (this.logger) {
                            this.logger.debug('awaiter.open_ack.resolved', {
                                requestId,
                                awaiterId: id,
                                topic: message.topic
                            });
                        }
                    }
                }
            }
            catch (error) {
                clearTimeout(awaiter.timeoutId);
                this.awaiters.delete(id);
                awaiter.reject(error);
                resolved = true;
                if (isOpenAck && requestId) {
                    if (this.logger) {
                        this.logger.debug('awaiter.open_ack.criteria_error', {
                            requestId,
                            awaiterId: id,
                            error: error.message,
                            topic: message.topic
                        });
                    }
                }
            }
        }
        if (isOpenAck && requestId && !resolved) {
            if (this.logger) {
                this.logger.debug('awaiter.open_ack.no_match', {
                    requestId,
                    topic: message.topic,
                    pendingAwaiters: this.awaiters.size,
                    payloadType: message.payload?.type,
                    payloadRequestId: message.payload?.requestId
                });
            }
        }
        return resolved;
    }
    getStats() {
        const now = Date.now();
        const ages = Array.from(this.awaiters.values()).map(a => now - a.createdAt);
        return {
            count: this.awaiters.size,
            maxSize: this.maxSize,
            utilization: this.awaiters.size / this.maxSize,
            oldestAge: ages.length > 0 ? Math.max(...ages) : 0,
            averageAge: ages.length > 0 ? ages.reduce((a, b) => a + b, 0) / ages.length : 0
        };
    }
    cancelByCriteria(testCriteria) {
        let cancelled = 0;
        for (const [id, awaiter] of this.awaiters) {
            try {
                if (testCriteria(awaiter)) {
                    clearTimeout(awaiter.timeoutId);
                    this.awaiters.delete(id);
                    awaiter.reject(new Error(`Awaiter ${id} cancelled by criteria`));
                    cancelled++;
                }
            }
            catch (error) {
                continue;
            }
        }
        return cancelled;
    }
    clear() {
        for (const [id, awaiter] of this.awaiters) {
            clearTimeout(awaiter.timeoutId);
            awaiter.reject(new Error(`AwaiterMap cleared - awaiter ${id} cancelled`));
        }
        this.awaiters.clear();
    }
    static createSessionIdCriteria(sessionId, expectedTopic) {
        return (message) => {
            if (message.topic !== expectedTopic) {
                return false;
            }
            try {
                const raw = message.payload;
                const payload = typeof raw === 'object' && raw !== null && !Buffer.isBuffer(raw)
                    ? raw
                    : JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : String(raw));
                return payload.sessionId === sessionId;
            }
            catch {
                return false;
            }
        };
    }
    static createCorrelationIdCriteria(correlationId, expectedTopic) {
        return (message) => {
            if (message.topic !== expectedTopic) {
                return false;
            }
            try {
                const raw = message.payload;
                const payload = typeof raw === 'object' && raw !== null && !Buffer.isBuffer(raw)
                    ? raw
                    : JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : String(raw));
                return payload.correlationId === correlationId;
            }
            catch {
                return false;
            }
        };
    }
}
