import tls from 'node:tls';
export function keyPlace(clientId, hold) {
    void clientId;
    return hold !== undefined && opens.has(hold) ? 'enclave' : 'file';
}
export class TlsHold {
    clientId;
    constructor(clientId) { this.clientId = clientId; }
    toJSON() { return '[tls]'; }
}
const held = new WeakMap();
const opens = new WeakMap();
export function holdConnection(open, clientId) {
    if (typeof open !== 'function')
        throw new TypeError('keys: holdConnection needs a function that opens the connection');
    const hold = new TlsHold(clientId);
    held.set(hold, {});
    opens.set(hold, open);
    return hold;
}
export function holdTls(from) {
    if (from.tls !== undefined)
        return known(from.tls);
    const hold = new TlsHold(from.clientId);
    held.set(hold, { cert: from.cert, key: from.key, ca: from.ca });
    return hold;
}
export function connectionTls(credentials) {
    if (credentials.tls !== undefined)
        return { tls: known(credentials.tls) };
    return { ca: credentials.ca, cert: credentials.cert, key: credentials.key };
}
function known(hold) {
    if (!(hold instanceof TlsHold) || !held.has(hold))
        throw new TypeError('keys: tls is not a TLS held by @asyx/tunnel-core (holdTls)');
    return hold;
}
function material(from) {
    if (from.tls !== undefined)
        return { ...held.get(known(from.tls)), clientId: from.tls.clientId };
    return { cert: from.cert, key: from.key, ca: from.ca, clientId: from.clientId };
}
export function holdsKey(from) {
    return connectionOf(from) !== undefined || !!material(from).key;
}
export function tlsPresent(from) {
    if (connectionOf(from) !== undefined)
        return { hasCert: true, hasKey: true, hasCa: true };
    const m = material(from);
    return { hasCert: !!m.cert, hasKey: !!m.key, hasCa: !!m.ca };
}
export function secureContextOf(hold) {
    const { ca, cert, key } = material({ tls: hold });
    const place = keyPlace(hold.clientId, hold);
    if (place !== 'file')
        throw new Error(`keys: no way to reach a key kept in ${place}`);
    return { secureContext: tls.createSecureContext({ ca, cert, key }) };
}
export function connectionOf(from) {
    return from.tls !== undefined ? opens.get(known(from.tls)) : undefined;
}
export function openMqtt(lib, url, options, from) {
    const open = connectionOf(from);
    if (open !== undefined) {
        if (typeof lib.MqttClient !== 'function')
            throw new Error('keys: this MQTT library cannot take a connection made by the key module');
        return new lib.MqttClient(() => open(), { ...options });
    }
    const { cert, key, ca, clientId } = material(from);
    const place = keyPlace(clientId, from.tls);
    if (place !== 'file')
        throw new Error(`keys: no way to reach a key kept in ${place}`);
    return lib.connect(url, { ...options, cert, key, ca });
}
