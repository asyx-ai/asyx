export const FrameType = {
    STREAM_OPEN: 0x01,
    STREAM_DATA: 0x02,
    STREAM_CLOSE: 0x03,
    STREAM_ERROR: 0x04,
    PING: 0x05,
    PONG: 0x06,
};
export const MAX_FRAME_PAYLOAD = 64 * 1024;
export const FRAME_HEADER_SIZE = 9;
export class TcpV1FramingError extends Error {
    constructor(message, code) {
        super(message);
        this.name = 'TcpV1FramingError';
        this.code = code;
    }
}
export function encodeFrame(frame) {
    const { type, streamId = 0, payload = Buffer.alloc(0) } = frame;
    if (type < FrameType.STREAM_OPEN || type > FrameType.PONG) {
        throw new TcpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    if (payloadBuf.length > MAX_FRAME_PAYLOAD) {
        throw new TcpV1FramingError(`Payload size ${payloadBuf.length} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (streamId === 0) {
            throw new TcpV1FramingError('StreamID required for non-PING/PONG frames', 'MISSING_STREAM_ID');
        }
        if (streamId > 0x00FFFFFF) {
            throw new TcpV1FramingError(`StreamID ${streamId} exceeds 24-bit limit`, 'INVALID_STREAM_ID');
        }
    }
    const frameBuf = Buffer.allocUnsafe(FRAME_HEADER_SIZE + payloadBuf.length);
    frameBuf[0] = type;
    frameBuf.writeUInt32BE(streamId & 0x00FFFFFF, 1);
    frameBuf.writeUInt32BE(payloadBuf.length, 5);
    if (payloadBuf.length > 0) {
        payloadBuf.copy(frameBuf, FRAME_HEADER_SIZE);
    }
    return frameBuf;
}
export function decodeFrame(data, offset = 0) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (buf.length - offset < FRAME_HEADER_SIZE) {
        throw new TcpV1FramingError(`Insufficient data for frame header: need ${FRAME_HEADER_SIZE} bytes, got ${buf.length - offset}`, 'INCOMPLETE_FRAME');
    }
    const view = offset > 0 ? buf.subarray(offset) : buf;
    const type = view[0];
    if (type < FrameType.STREAM_OPEN || type > FrameType.PONG) {
        throw new TcpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const streamId = view.readUInt32BE(1) & 0x00FFFFFF;
    const payloadLength = view.readUInt32BE(5);
    if (payloadLength > MAX_FRAME_PAYLOAD) {
        throw new TcpV1FramingError(`Payload length ${payloadLength} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    const totalFrameSize = FRAME_HEADER_SIZE + payloadLength;
    if (view.length < totalFrameSize) {
        throw new TcpV1FramingError(`Insufficient data for frame payload: need ${totalFrameSize} bytes, got ${view.length}`, 'INCOMPLETE_FRAME');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (streamId === 0) {
            throw new TcpV1FramingError('StreamID required for non-PING/PONG frames', 'MISSING_STREAM_ID');
        }
    }
    const payload = payloadLength > 0
        ? view.subarray(FRAME_HEADER_SIZE, FRAME_HEADER_SIZE + payloadLength)
        : Buffer.alloc(0);
    return {
        type,
        streamId,
        payload,
        consumed: totalFrameSize,
    };
}
export function validateFrame(frame) {
    const { type, streamId = 0, payload = Buffer.alloc(0) } = frame;
    if (type < FrameType.STREAM_OPEN || type > FrameType.PONG) {
        throw new TcpV1FramingError(`Invalid frame type: ${type}`, 'INVALID_FRAME_TYPE');
    }
    const payloadBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    if (payloadBuf.length > MAX_FRAME_PAYLOAD) {
        throw new TcpV1FramingError(`Payload size ${payloadBuf.length} exceeds max ${MAX_FRAME_PAYLOAD}`, 'PAYLOAD_TOO_LARGE');
    }
    if (type !== FrameType.PING && type !== FrameType.PONG) {
        if (streamId === 0) {
            throw new TcpV1FramingError('StreamID required for non-PING/PONG frames', 'MISSING_STREAM_ID');
        }
        if (streamId > 0x00FFFFFF) {
            throw new TcpV1FramingError(`StreamID ${streamId} exceeds 24-bit limit`, 'INVALID_STREAM_ID');
        }
    }
}
