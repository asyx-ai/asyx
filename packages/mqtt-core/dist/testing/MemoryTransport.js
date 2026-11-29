export class MemoryTransport {
    connected = false;
    subs = new Set();
    msgCb = () => { };
    onConn = [];
    onDisc = [];
    async connect(_) {
        this.connected = true;
        this.onConn.forEach((f) => f());
    }
    async end() {
        this.connected = false;
        this.onDisc.forEach((f) => f());
    }
    async publish(p) {
        if (!this.connected)
            throw new Error("not connected");
        const payload = typeof p.payload === "string" ? new TextEncoder().encode(p.payload) : p.payload;
        for (const sub of this.subs) {
            if (p.topic === sub || p.topic.startsWith(sub + "/")) {
                this.msgCb({ topic: p.topic, payload });
                break;
            }
            if (sub.endsWith("/#")) {
                const base = sub.slice(0, -2);
                if (p.topic.startsWith(base + "/")) {
                    this.msgCb({ topic: p.topic, payload });
                    break;
                }
            }
        }
    }
    async subscribe(topic, qos = 0) {
        this.subs.add(topic);
        return { topic, qos };
    }
    async unsubscribe(topic) {
        this.subs.delete(topic);
    }
    onMessage(cb) { this.msgCb = cb; }
    onConnect(cb) { this.onConn.push(cb); }
    onDisconnect(cb) { this.onDisc.push(cb); }
}
