import { Transport } from "./transport.js";
import { Policy } from "./policy.js";
import { PublishPacket, Message, SubAck } from "./types.js";
type MsgHandler = (m: Message) => void;
export declare class MqttCore {
    private t;
    private policy;
    private handlers;
    constructor(transport: Transport, policy: Policy);
    onMessage(h: MsgHandler): () => boolean;
    connect(opts: Parameters<Transport["connect"]>[0]): Promise<void>;
    end(): Promise<void>;
    publish(p: PublishPacket): Promise<void>;
    subscribe(topic: string, qos?: 0 | 1): Promise<SubAck>;
    unsubscribe(topic: string): Promise<void>;
}
export {};
