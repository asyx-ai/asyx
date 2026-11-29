import { MqttCore, Transport } from "@asyx/mqtt-core";
import { ClientPolicy } from "./policy.js";
export interface AsyxMqttClientConfig {
    clientId: string;
}
export declare class AsyxMqttClient {
    readonly core: MqttCore;
    readonly policy: ClientPolicy;
    readonly cfg: AsyxMqttClientConfig;
    constructor(transport: Transport, cfg: AsyxMqttClientConfig);
    subscribeControl(): Promise<import("@asyx/mqtt-core").SubAck>;
    onMessage(cb: Parameters<MqttCore["onMessage"]>[0]): () => boolean;
    subscribeControlWildcard(): Promise<import("@asyx/mqtt-core").SubAck>;
    publishRaw(topic: string, payload: string): Promise<void>;
}
