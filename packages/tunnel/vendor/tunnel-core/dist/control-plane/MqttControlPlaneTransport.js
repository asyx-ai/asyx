import { MqttControlPlaneClient } from './MqttControlPlaneClient.js';
export class MqttControlPlaneTransport {
    constructor(client) {
        this.client = client;
        this._messageHandler = null;
        this._connectHandler = null;
        this._disconnectHandler = null;
        const originalOnConnected = this.client.onConnected;
        const originalOnOffline = this.client.onOffline;
        this.client.onConnected = async (mqttClient) => {
            if (this._messageHandler) {
                this.client.setMessageHandler(this._messageHandler);
            }
            if (originalOnConnected) {
                await originalOnConnected(mqttClient);
            }
            if (this._connectHandler) {
                this._connectHandler();
            }
        };
        this.client.onOffline = (reason) => {
            if (originalOnOffline) {
                originalOnOffline(reason);
            }
            if (this._disconnectHandler) {
                this._disconnectHandler(new Error(reason));
            }
        };
    }
    async connect(opts) {
        if (!this.client.isOnline()) {
            await this.client.connect();
        }
    }
    async end() {
        return this.client.disconnect();
    }
    async publish(p) {
        const payload = p.payload instanceof Uint8Array
            ? Buffer.from(p.payload)
            : (typeof p.payload === 'string' ? p.payload : p.payload);
        return this.client.publish(p.topic, payload, { qos: p.qos ?? 0, retain: p.retain ?? false });
    }
    async subscribe(topic, qos = 0) {
        return this.client.subscribe(topic, qos);
    }
    async unsubscribe(topic) {
        return this.client.unsubscribe(topic);
    }
    onMessage(cb) {
        this._messageHandler = cb;
        this.client.setMessageHandler(cb);
    }
    onConnect(cb) {
        this._connectHandler = cb;
        if (this.client.isOnline()) {
            cb();
        }
    }
    onDisconnect(cb) {
        this._disconnectHandler = cb;
    }
    getClient() {
        return this.client;
    }
}
