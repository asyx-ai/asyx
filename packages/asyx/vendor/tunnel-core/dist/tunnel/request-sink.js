import http from 'node:http';
export const LOOPBACK_ADDRESSES = Object.freeze([
    { address: '127.0.0.1', family: 4 },
    { address: '::1', family: 6 },
]);
export const MAX_ANSWER_HEADER_BYTES = 36 * 1024;
export function loopbackLookup(_hostname, options, callback) {
    const cb = (typeof options === 'function' ? options : callback);
    const all = typeof options === 'object' && options !== null && options.all;
    if (all)
        cb(null, LOOPBACK_ADDRESSES.map((a) => ({ ...a })));
    else
        cb(null, LOOPBACK_ADDRESSES[0].address, LOOPBACK_ADDRESSES[0].family);
}
export class LocalPortSink {
    port;
    constructor(port) {
        this.port = port;
    }
    request({ method, path, headers }, onResponse) {
        return http.request({ hostname: 'localhost', port: this.port, path, method, headers: headers,
            lookup: loopbackLookup, autoSelectFamily: true, maxHeaderSize: MAX_ANSWER_HEADER_BYTES }, onResponse);
    }
}
