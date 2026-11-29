import { MqttCore } from "@asyx/mqtt-core";
import { ClientPolicy } from "./policy.js";
import { controlWildcard } from "./topics.js";
import * as topics from "./topics.js";
export class AsyxMqttClient {
    core;
    policy;
    cfg;
    constructor(transport, cfg) {
        this.policy = new ClientPolicy();
        this.core = new MqttCore(transport, this.policy);
        this.cfg = cfg;
    }
    async subscribeControl() {
        const topic = controlWildcard(this.cfg.clientId);
        return this.core.subscribe(topic, 0);
    }
    onMessage(cb) {
        return this.core.onMessage(cb);
    }
    subscribeControlWildcard() {
        return this.core.subscribe(topics.controlWildcard(this.cfg.clientId));
    }
    publishRaw(topic, payload) {
        return this.core.publish({ topic, payload });
    }
}
