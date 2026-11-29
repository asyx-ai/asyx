import { AwaiterMap } from './awaiter-map.js';
export class MessageIngress {
    constructor(options = {}) {
        this.awaiterMap = new AwaiterMap(options.maxAwaiters || 100, options.logger || null);
        this.dispatcher = null;
        this.observability = options.observability || false;
        this.onObserve = options.onObserve || null;
        this.messageCounter = 0;
    }
    _observe(line) {
        if (this.onObserve)
            this.onObserve(line);
    }
    setDispatcher(dispatcher) {
        this.dispatcher = dispatcher;
    }
    registerAwaiter(criteria, timeoutMs = 5000) {
        return this.awaiterMap.register(criteria, timeoutMs);
    }
    cancelAwaitersByCriteria(testCriteria) {
        return this.awaiterMap.cancelByCriteria(testCriteria);
    }
    async handleMessage(message) {
        const msgId = ++this.messageCounter;
        const ts = Date.now();
        const sizeBytes = message.payload ? message.payload.length : 0;
        let parsedMessage;
        let parseStatus = 'success';
        try {
            const raw = message.payload;
            const buffer = typeof raw === 'string' ? Buffer.from(raw, 'utf8')
                : Buffer.isBuffer(raw) ? raw
                    : ArrayBuffer.isView(raw) ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
                        : raw instanceof ArrayBuffer ? Buffer.from(raw)
                            : null;
            let parsedPayload;
            if (buffer) {
                try {
                    parsedPayload = JSON.parse(buffer.toString('utf8'));
                }
                catch {
                    parseStatus = 'json_parse_error';
                }
            }
            parsedMessage = {
                topic: message.topic,
                payload: parsedPayload,
                raw: buffer,
                sizeBytes,
                msgId,
                ts
            };
        }
        catch (error) {
            parseStatus = 'parse_error';
            parsedMessage = {
                topic: message.topic,
                payload: undefined,
                raw: message.payload,
                sizeBytes,
                msgId,
                ts,
                error: error.message
            };
        }
        if (this.observability) {
            this._observe(`[ingress] ts=${ts} msgId=${msgId} topic=${parsedMessage.topic} parseStatus=${parseStatus} sizeBytes=${sizeBytes}`);
        }
        const awaiterResolved = this.awaiterMap.processMessage(parsedMessage);
        if (this.dispatcher) {
            try {
                await this.dispatcher(parsedMessage);
                if (this.observability) {
                    this._observe(`[dispatch] ts=${Date.now()} msgId=${msgId} dispatched=true`);
                }
            }
            catch (error) {
                if (this.observability) {
                    this._observe(`[dispatch] ts=${Date.now()} msgId=${msgId} dispatched=false error=${error.message}`);
                }
                throw error;
            }
        }
        return {
            msgId,
            awaiterResolved,
            parseStatus,
            sizeBytes
        };
    }
    getStats() {
        return {
            messageCounter: this.messageCounter,
            awaiterStats: this.awaiterMap.getStats(),
            hasDispatcher: !!this.dispatcher,
            observabilityEnabled: this.observability
        };
    }
    clear() {
        this.awaiterMap.clear();
    }
    awaitSessionId(sessionId, expectedTopic, timeoutMs = 5000) {
        const criteria = AwaiterMap.createSessionIdCriteria(sessionId, expectedTopic);
        return this.registerAwaiter(criteria, timeoutMs);
    }
    awaitCorrelationId(correlationId, expectedTopic, timeoutMs = 5000) {
        const criteria = AwaiterMap.createCorrelationIdCriteria(correlationId, expectedTopic);
        return this.registerAwaiter(criteria, timeoutMs);
    }
}
