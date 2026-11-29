export class TunnelError extends Error {
    code;
    retryable;
    details;
    constructor(code, message = code, { retryable = false, cause, details } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = new.target.name;
        this.code = code;
        this.retryable = retryable;
        if (details !== undefined)
            this.details = details;
    }
}
export class SetupRequiredError extends TunnelError {
    constructor(code = 'setup_required', message, opts) { super(code, message, { retryable: false, ...opts }); }
}
export class RefusedError extends TunnelError {
    constructor(code, message, opts) { super(code || 'refused', message, { retryable: false, ...opts }); }
}
export class ConnectionError extends TunnelError {
    constructor(code = 'connection_failed', message, opts) { super(code, message, { retryable: true, ...opts }); }
}
export class ConfigError extends TunnelError {
    constructor(code = 'invalid_config', message, opts) { super(code, message, { retryable: false, ...opts }); }
}
export class InternalError extends TunnelError {
    constructor(code = 'internal', message, opts) { super(code, message, { retryable: false, ...opts }); }
}
export function toTunnelError(e, fallbackCode = 'internal') {
    if (e instanceof TunnelError)
        return e;
    const message = e?.message;
    return new InternalError(fallbackCode, typeof message === 'string' && message ? message : String(e), { cause: e });
}
