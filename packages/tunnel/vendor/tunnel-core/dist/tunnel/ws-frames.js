const CLOSE = 0x8;
const PING = 0x9;
const PONG = 0xa;
export class FrameReader {
    constructor() {
        this.header = [];
        this.left = 0;
        this.quiet = false;
        this.closed = false;
    }
    get between() {
        return this.left === 0 && this.header.length === 0;
    }
    read(bytes) {
        let messages = 0;
        let quiet = 0;
        for (let at = 0; at < bytes.length;) {
            if (this.left > 0) {
                const passed = Math.min(this.left, bytes.length - at);
                this.left -= passed;
                at += passed;
                if (this.quiet)
                    quiet += passed;
                continue;
            }
            const { header } = this;
            header.push(bytes[at++]);
            if (header.length < 2)
                continue;
            const short = header[1] & 0x7f;
            const lengthBytes = short === 126 ? 2 : short === 127 ? 8 : 0;
            if (header.length < 2 + lengthBytes + (header[1] & 0x80 ? 4 : 0))
                continue;
            const opcode = header[0] & 0x0f;
            this.left = lengthBytes === 0 ? short : header.slice(2, 2 + lengthBytes).reduce((total, byte) => total * 256 + byte, 0);
            this.quiet = opcode === PING || opcode === PONG;
            if (this.quiet)
                quiet += header.length;
            if (opcode === CLOSE)
                this.closed = true;
            if (opcode < CLOSE && header[0] & 0x80)
                messages += 1;
            this.header = [];
        }
        return { messages, quiet };
    }
}
export const SERVER_PING = Buffer.from([0x80 | PING, 0]);
export const CLIENT_PING = Buffer.from([0x80 | PING, 0x80, 0, 0, 0, 0]);
export function closeFrame(code, reason) {
    const text = Buffer.from(reason);
    return Buffer.concat([Buffer.from([0x80 | CLOSE, 2 + text.length, code >> 8, code & 0xff]), text]);
}
