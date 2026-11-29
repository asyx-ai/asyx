import { Transport } from "../transport.js";
import { ConnectOptions, PublishPacket, SubAck, Message } from "../types.js";
export declare class MemoryTransport implements Transport {
    private connected;
    private subs;
    private msgCb;
    private onConn;
    private onDisc;
    connect(_: ConnectOptions): Promise<void>;
    end(): Promise<void>;
    publish(p: PublishPacket): Promise<void>;
    subscribe(topic: string, qos?: 0 | 1): Promise<SubAck>;
    unsubscribe(topic: string): Promise<void>;
    onMessage(cb: (m: Message) => void): void;
    onConnect(cb: () => void): void;
    onDisconnect(cb: (e?: unknown) => void): void;
}
