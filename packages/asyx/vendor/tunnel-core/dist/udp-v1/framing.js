export const FrameType = {
    UDP_DGRAM: 0x10,
    UDP_CLOSE: 0x11,
    PING: 0x05,
    PONG: 0x06,
};
export const MAX_FRAME_PAYLOAD = 64 * 1024;
export const FRAME_HEADER_SIZE = 9;
export class UdpV1FramingError extends Error {
    constructor(message, code) {
        super(message);
        this.name = 'UdpV1FramingError';
        this.code = code;
    }
}
export function encodeFrame(frame) {
    const { type, flowId = 0, payload = Buffer.alloc(0) } = frame;
    const validTypes = [FrameType.UDP_DGRAM, FrameType.UDP_CLOSE, FrameType.PING, FrameType.PONG];
    if (!validTypes.includes(type)) {
        throw new UdpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    if (payloadBuf.length > MAX_FRAME_PAYLOAD) {
        throw new UdpV1FramingError(`Payload size ${payloadBuf.length} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (flowId === 0) {
            throw new UdpV1FramingError('FlowID required for non-PING/PONG frames', 'MISSING_FLOW_ID');
        }
        if (flowId > 0xFFFFFFFF) {
            throw new UdpV1FramingError(`FlowID ${flowId} exceeds 32-bit limit`, 'INVALID_FLOW_ID');
        }
    }
    const frameBuf = Buffer.allocUnsafe(FRAME_HEADER_SIZE + payloadBuf.length);
    frameBuf[0] = type;
    frameBuf.writeUInt32BE(flowId, 1);
    frameBuf.writeUInt32BE(payloadBuf.length, 5);
    if (payloadBuf.length > 0) {
        payloadBuf.copy(frameBuf, FRAME_HEADER_SIZE);
    }
    return frameBuf;
}
export function decodeFrame(data, offset = 0) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (buf.length - offset < FRAME_HEADER_SIZE) {
        throw new UdpV1FramingError(`Insufficient data for frame header: need ${FRAME_HEADER_SIZE} bytes, got ${buf.length - offset}`, 'INCOMPLETE_FRAME');
    }
    const view = offset > 0 ? buf.subarray(offset) : buf;
    const type = view[0];
    const validTypes = [FrameType.UDP_DGRAM, FrameType.UDP_CLOSE, FrameType.PING, FrameType.PONG];
    if (!validTypes.includes(type)) {
        throw new UdpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const flowId = view.readUInt32BE(1);
    const payloadLength = view.readUInt32BE(5);
    if (payloadLength > MAX_FRAME_PAYLOAD) {
        throw new UdpV1FramingError(`Payload length ${payloadLength} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    const totalFrameSize = FRAME_HEADER_SIZE + payloadLength;
    if (view.length < totalFrameSize) {
        throw new UdpV1FramingError(`Insufficient data for frame payload: need ${totalFrameSize} bytes, got ${view.length}`, 'INCOMPLETE_FRAME');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (flowId === 0) {
            throw new UdpV1FramingError('FlowID required for non-PING/PONG frames', 'MISSING_FLOW_ID');
        }
    }
    const payload = payloadLength > 0
        ? view.subarray(FRAME_HEADER_SIZE, FRAME_HEADER_SIZE + payloadLength)
        : Buffer.alloc(0);
    return {
        type,
        flowId,
        payload,
        consumed: totalFrameSize,
    };
}
export function validateFrame(frame) {
    const { type, flowId = 0, payload = Buffer.alloc(0) } = frame;
    const validTypes = [FrameType.UDP_DGRAM, FrameType.UDP_CLOSE, FrameType.PING, FrameType.PONG];
    if (!validTypes.includes(type)) {
        throw new UdpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    if (payloadBuf.length > MAX_FRAME_PAYLOAD) {
        throw new UdpV1FramingError(`Payload size ${payloadBuf.length} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (flowId === 0) {
            throw new UdpV1FramingError('FlowID required for non-PING/PONG frames', 'MISSING_FLOW_ID');
        }
        if (flowId > 0xFFFFFFFF) {
            throw new UdpV1FramingError(`FlowID ${flowId} exceeds 32-bit limit`, 'INVALID_FLOW_ID');
        }
    }
}
