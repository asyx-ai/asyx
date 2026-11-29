import { MemoryTransport } from "@asyx/mqtt-client";
let sharedTransport = null;
export function getSharedTransport() {
    if (!sharedTransport) {
        sharedTransport = new MemoryTransport();
    }
    return sharedTransport;
}
export function resetSharedTransport() {
    sharedTransport = null;
}
