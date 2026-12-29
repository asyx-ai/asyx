'use strict';
const ADDRESS = /^(https?):\/\/(\[::1\]|[a-z0-9._-]+)(?::([1-9][0-9]{0,4}))?([/?#][!-[\]-~]*)?$/i;
const NAME = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)*[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const HERE = /^(?:\[::1\]|127\.0\.0\.1|(?:.*\.)?localhost)$/;
const MOST = 2048;
function partsOf(text) {
    const m = typeof text === 'string' && text.length <= MOST ? ADDRESS.exec(text) : null;
    if (!m)
        return null;
    const scheme = m[1].toLowerCase();
    const host = m[2].toLowerCase();
    const usual = scheme === 'https' ? 443 : 80;
    const port = Number(m[3] || usual);
    if (port > 65535 || (host !== '[::1]' && !IPV4.test(host) && (host.length > 253 || !NAME.test(host))))
        return null;
    const here = HERE.test(host);
    if (scheme === 'http' && !here)
        return null;
    const path = (m[4] || '').replace(/#.*$/, '');
    return { address: `${scheme}://${host}${port === usual ? '' : `:${port}`}`, scheme, host, port, path: path.startsWith('/') ? path : `/${path}`, here };
}
const addressOf = (text) => partsOf(text)?.address ?? null;
module.exports = { addressOf, partsOf };
