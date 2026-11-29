export class MqttCore {
    t;
    policy;
    handlers = new Set();
    constructor(transport, policy) {
        this.t = transport;
        this.policy = policy;
        this.t.onMessage((m) => this.handlers.forEach((h) => h(m)));
    }
    onMessage(h) {
        this.handlers.add(h);
        return () => this.handlers.delete(h);
    }
    async connect(opts) {
        await this.t.connect(opts);
    }
    async end() { await this.t.end(); }
    async publish(p) {
        if (!this.policy.canPublish(p.topic))
            throw new Error("publish not allowed");
        await this.t.publish(p);
    }
    async subscribe(topic, qos = 0) {
        if (!this.policy.canSubscribe(topic))
            throw new Error("subscribe not allowed");
        return this.t.subscribe(topic, qos);
    }
    async unsubscribe(topic) {
        await this.t.unsubscribe(topic);
    }
}
