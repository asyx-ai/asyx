function isoNow() {
    return new Date().toISOString();
}
const LEVEL_ORDER = { error: 40, warn: 30, info: 20, debug: 10 };
function normalizeLevel(value) {
    const v = String(value || '').trim().toLowerCase();
    if (v in LEVEL_ORDER)
        return v;
    return 'warn';
}
const ENV_LEVEL = normalizeLevel(process.env.ASYX_LOG_LEVEL || process.env.LOG_LEVEL);
function shouldEmit(level) {
    const desired = LEVEL_ORDER[ENV_LEVEL] ?? LEVEL_ORDER.warn;
    const actual = LEVEL_ORDER[normalizeLevel(level)] ?? LEVEL_ORDER.error;
    return actual >= desired;
}
function emit(level, msg, fields = {}) {
    const entry = {
        ts: isoNow(),
        lvl: level,
        msg,
        fields: fields && typeof fields === 'object' ? fields : {},
    };
    const line = JSON.stringify(entry);
    if (!shouldEmit(level))
        return;
    if (level === 'error') {
        console.error(line);
    }
    else if (level === 'warn') {
        console.warn(line);
    }
    else if (level === 'debug') {
        console.debug(line);
    }
    else {
        console.log(line);
    }
}
export function log(level, msg, fields = {}) {
    emit(level, msg, fields);
}
export const logger = {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    log,
};
export default logger;
