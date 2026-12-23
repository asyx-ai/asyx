'use strict';
const tls = require('node:tls');
const fs = require('node:fs');
const { readPair } = require('./pair.js');
const CERTIFICATE_REFUSED = /alert (bad |unsupported |revoked |expired |unknown )?certificate|certificate (revoked|expired|unknown)/i;
const KEEPALIVE_S = 1200;
const text = (s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
const number = (n) => Buffer.from([n >> 8, n & 255]);
function packet(first, ...parts) {
    const body = Buffer.concat(parts);
    const length = [];
    let n = body.length;
    do {
        length.push((n % 128) | (n > 127 ? 128 : 0));
        n = Math.floor(n / 128);
    } while (n > 0);
    return Buffer.concat([Buffer.from([first, ...length]), body]);
}
function firstPacket(bytes) {
    let length = 0;
    let at = 1;
    for (let shift = 1;; shift *= 128, at += 1) {
        if (at >= bytes.length || at > 4)
            return null;
        length += (bytes[at] & 127) * shift;
        if (bytes[at] < 128)
            break;
    }
    const end = at + 1 + length;
    return bytes.length < end ? null : { first: bytes[0], body: bytes.subarray(at + 1, end), rest: bytes.subarray(end) };
}
class OneConnection {
    #identity;
    #socket = null;
    #bytes = Buffer.alloc(0);
    #waiting = new Map();
    #lastId = 0;
    #message = () => { };
    #gone = () => { };
    constructor(identity) { this.#identity = identity; }
    onMessage(f) { this.#message = f; }
    onConnect() { }
    onDisconnect(f) { this.#gone = f; }
    async connect({ clientId }) {
        const { endpoint, caPath } = this.#identity;
        const pair = await readPair(this.#identity);
        return new Promise((resolve, reject) => {
            let up = false;
            let accepted = false;
            let lost;
            const no = (refused, why) => reject(Object.assign(new Error(why), { refused }));
            const socket = tls.connect({ host: endpoint, servername: endpoint, port: 443, ALPNProtocols: ['x-amzn-mqtt-ca'], ca: fs.readFileSync(caPath), cert: pair.cert, key: pair.key });
            this.#socket = socket;
            socket.once('secureConnect', () => { up = true; socket.write(packet(0x10, text('MQTT'), Buffer.from([4, 2]), number(KEEPALIVE_S), text(clientId))); });
            socket.on('error', (e) => { lost = e; });
            socket.once('close', () => {
                if (accepted)
                    this.#gone(lost);
                else
                    no(lost ? CERTIFICATE_REFUSED.test(lost.message) : up, lost?.message || 'closed');
            });
            this.#waiting.set('connack', (body) => {
                accepted = body[1] === 0;
                if (accepted)
                    resolve();
                else {
                    no(body[1] !== 3, `connack ${body[1]}`);
                    socket.destroy();
                }
            });
            socket.on('data', (d) => {
                this.#bytes = Buffer.concat([this.#bytes, d]);
                try {
                    for (let p; (p = firstPacket(this.#bytes));) {
                        this.#bytes = p.rest;
                        this.#received(p);
                    }
                }
                catch (e) {
                    socket.destroy(e);
                }
            });
        });
    }
    #received({ first, body }) {
        const kind = first >> 4;
        const done = (key) => { const f = this.#waiting.get(key); this.#waiting.delete(key); f?.(body); };
        if (kind === 2)
            done('connack');
        if (kind === 4 || kind === 9)
            done(body.readUInt16BE(0));
        if (kind !== 3)
            return;
        const end = 2 + body.readUInt16BE(0);
        const qos = (first >> 1) & 3;
        if (qos)
            this.#socket.write(packet(0x40, body.subarray(end, end + 2)));
        this.#message({ topic: body.toString('utf8', 2, end), payload: body.subarray(end + (qos ? 2 : 0)) });
    }
    #send(first, build) {
        const id = this.#lastId += 1;
        return new Promise((resolve) => { this.#waiting.set(id, resolve); this.#socket.write(packet(first, ...build(number(id)))); });
    }
    async subscribe(topic, qos = 1) {
        const granted = (await this.#send(0x82, (id) => [id, text(topic), Buffer.from([qos])]))[2];
        if (granted === 128)
            throw new Error('refused');
        return { topic, qos: granted };
    }
    async publish({ topic, payload }) { await this.#send(0x32, (id) => [text(topic), id, Buffer.from(payload)]); }
    async unsubscribe() { }
    async end() {
        const socket = this.#socket;
        if (!socket || socket.destroyed)
            return;
        await new Promise((r) => { socket.once('close', r); socket.end(packet(0xe0)); setTimeout(() => socket.destroy(), 1000).unref(); });
    }
    abort() { this.#socket?.destroy(); }
}
module.exports = { OneConnection, CERTIFICATE_REFUSED };
