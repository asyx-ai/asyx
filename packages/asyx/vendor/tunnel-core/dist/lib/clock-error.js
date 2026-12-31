export class TunnelError extends Error {
    constructor(code, message = code, { retryable = false, cause, details } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = new.target.name;
        this.code = code;
        this.retryable = retryable;
        this.details;
        if (details !== undefined)
            this.details = details;
    }
}
export class ClockError extends TunnelError {
    constructor(offsetMs, { certain = true, cause } = {}) {
        super('computer_clock_wrong', clockSentence(offsetMs, certain), { retryable: false, cause, details: { offsetMs, certain } });
    }
}
function clockSentence(offsetMs, certain) {
    if (offsetMs === null) {
        return certain ? "This computer's clock is wrong." : "A server's certificate was refused for its dates, so this computer's clock may be wrong.";
    }
    const minutes = Math.max(1, Math.round(Math.abs(offsetMs) / 60_000));
    const [n, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.round(minutes / 60), 'hour'];
    return `This computer's clock is off by about ${n} ${unit}${n === 1 ? '' : 's'}.`;
}
