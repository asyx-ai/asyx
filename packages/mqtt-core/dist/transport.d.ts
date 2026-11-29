import { ConnectOptions, PublishPacket, SubAck, Message } from "./types.js";
export interface Transport {
    connect(opts: ConnectOptions): Promise<void>;
    end(): Promise<void>;
    publish(p: PublishPacket): Promise<void>;
    subscribe(topic: string, qos?: 0 | 1): Promise<SubAck>;
    unsubscribe(topic: string): Promise<void>;
    onMessage(cb: (m: Message) => void): void;
    onConnect(cb: () => void): void;
    onDisconnect(cb: (err?: unknown) => void): void;
}
