import { Transport, PublishPacket, SubAck, Message, ConnectOptions } from "@asyx/mqtt-core";
import type { AwsIotConfig } from "./config.js";
import type { SecureContext } from "node:tls";
import type { Duplex } from "node:stream";
export declare class WaitForConnectError extends Error {
    reason: 'timeout' | 'terminated';
    constructor(reason: 'timeout' | 'terminated');
}
type LoggerLike = {
    debug: (m: string, f?: any) => void;
    info: (m: string, f?: any) => void;
    warn: (m: string, f?: any) => void;
    error: (m: string, f?: any) => void;
};
export interface AwsIotTransportTls {
    secureContext?: (cfg: AwsIotConfig) => SecureContext | Promise<SecureContext>;
    connection?: (cfg: AwsIotConfig) => Duplex | undefined;
}
export declare class AwsIotTransport implements Transport {
    private client?;
    private onMsg?;
    private onConn?;
    private onDisc?;
    private wired;
    private logger?;
    private connected;
    private retryCount;
    private backoffMinMs;
    private backoffMaxMs;
    private connectWaiters;
    private _waitForConnectPromise;
    private _waitForConnectListeners;
    private _connectOptions?;
    private _lastMqttError;
    private _mqttTraceEnabled;
    private _sessionClientId?;
    private tls?;
    constructor(logger?: LoggerLike, tls?: AwsIotTransportTls);
    getLastMqttError(): {
        event: string;
        code?: number | string;
        message?: string;
        reason?: string;
        clientId?: string;
    } | null;
    setClientId(clientId: string): void;
    connect(opts: ConnectOptions): Promise<void>;
    private _extractMqttReason;
    end(): Promise<void>;
    onMessage(fn: (m: Message) => void): void;
    onConnect(cb: () => void): void;
    onDisconnect(cb: (err?: unknown) => void): void;
    publish(p: PublishPacket): Promise<void>;
    subscribe(topic: string, qos?: 0 | 1): Promise<SubAck>;
    unsubscribe(topic: string): Promise<void>;
    private _wireEvents;
    private _scheduleBackoff;
    isControlPlaneConnected(): boolean;
    waitForConnect(timeoutMs?: number): Promise<void>;
    forceReconnect(): Promise<void>;
    private _open;
    private recreateClient;
}
export {};
