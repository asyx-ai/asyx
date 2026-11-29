export type QoS = 0 | 1;
export interface PublishPacket {
    topic: string;
    payload: Uint8Array | string;
    qos?: QoS;
    retain?: boolean;
}
export interface SubAck {
    topic: string;
    qos: QoS;
}
export interface Message {
    topic: string;
    payload: Uint8Array;
}
export interface ConnectOptions {
    clientId: string;
    keepaliveSec?: number;
    protocol?: "wss" | "tls";
    keepalive?: number;
    clean?: boolean;
    reconnectPeriodMs?: number;
    port?: number;
    reconnectMinMs?: number;
    reconnectMaxMs?: number;
}
