export function adaptLogger(logger) {
    const wrap = (level) => (msgOrFields, maybeFields) => (typeof msgOrFields === 'string'
        ? logger[level](msgOrFields, maybeFields)
        : logger[level](maybeFields, msgOrFields));
    return { info: wrap('info'), warn: wrap('warn'), error: wrap('error'), debug: wrap('debug') };
}
