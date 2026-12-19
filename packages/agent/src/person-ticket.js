'use strict';
const { createPublicKey, verify } = require('node:crypto');
const ISSUER = 'https://agents.asyx.ai';
const LIFE_SEC = 120;
const HOW = Object.freeze(['passkey', 'email']);
const text = (v) => typeof v === 'string' && v.length > 0;
const part = (p) => { const v = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new Error('not an object'); return v; };
function keyNumberOf(ticket) {
    const pieces = String(ticket).split('.');
    try {
        const { alg, kid } = part(pieces[0]);
        return pieces.length === 3 && alg === 'RS256' && text(kid) ? kid : null;
    }
    catch {
        return null;
    }
}
function checkPersonTicket(ticket, { keys, serviceId, account, request }, { nowSec = Math.floor(Date.now() / 1000), aheadSec = 30 } = {}) {
    const no = (why) => ({ ok: false, why });
    if (!text(serviceId) || !text(account) || !text(request) || !Number.isFinite(nowSec) || !Number.isFinite(aheadSec))
        return no('nothing to check it against');
    const pieces = String(ticket).split('.');
    let header;
    let c;
    try {
        if (pieces.length !== 3)
            throw new Error('not three parts');
        header = part(pieces[0]);
        c = part(pieces[1]);
    }
    catch {
        return no('not a ticket');
    }
    const jwk = header.alg === 'RS256' && text(header.kid) ? (Array.isArray(keys) ? keys : []).find((k) => k?.kid === header.kid && k.kty === 'RSA') : null;
    if (!jwk)
        return no('no published key signed it');
    let signed = false;
    try {
        signed = verify('RSA-SHA256', Buffer.from(`${pieces[0]}.${pieces[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(pieces[2], 'base64url'));
    }
    catch {
        signed = false;
    }
    if (!signed)
        return no('the signature is wrong');
    if (c.iss !== ISSUER)
        return no('another issuer');
    if (c.use !== 'person')
        return no('not for a person');
    if (c.aud !== serviceId)
        return no('for another Onty');
    if (c.account !== account)
        return no('for another account');
    if (c.request !== request)
        return no('for another sign-in');
    if (!Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || c.exp - c.iat !== LIFE_SEC)
        return no('its life is not two minutes');
    if (c.iat > nowSec + aheadSec)
        return no('it is from the future');
    if (c.exp <= nowSec - aheadSec)
        return no('it has ended');
    if (!text(c.sub) || !text(c.email) || !text(c.jti) || !Array.isArray(c.amr) || c.amr.length !== 1 || !HOW.includes(c.amr[0]) || !Number.isSafeInteger(c.auth_time) || c.auth_time > c.iat)
        return no('it does not say who signed in, how and when');
    return { ok: true, person: { id: c.sub, email: c.email, account: c.account, how: c.amr[0], signedInAt: c.auth_time }, use: { request: c.request, jti: c.jti, until: c.exp + aheadSec } };
}
module.exports = { ISSUER, LIFE_SEC, checkPersonTicket, keyNumberOf };
