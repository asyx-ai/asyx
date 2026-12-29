'use strict';
const { createPublicKey, verify } = require('node:crypto');
const ISSUER = 'https://agents.asyx.ai';
const LIFE_SEC = 120;
const HOW = Object.freeze(['passkey', 'email']);
const text = (v) => typeof v === 'string' && v.length > 0;
const part = (p) => { const v = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new Error('not an object'); return v; };
const WHY = Object.freeze({
    not_a_ticket: 'not a ticket',
    not_a_token: 'not a token',
    key_not_published: 'no published key signed it',
    signature_wrong: 'the signature is wrong',
    issuer_wrong: 'another issuer',
    not_for_a_person: 'not for a person',
    not_for_an_agent: 'not for an agent',
    other_onty: 'for another Onty',
    other_address: 'for another address',
    address_not_named: 'it names an address, and this app has named none',
    address_missing: 'it names no address',
    other_account: 'for another account',
    other_sign_in: 'for another sign-in',
    life_wrong: 'its life is not two minutes',
    from_the_future: 'it is from the future',
    ended: 'it has ended',
    person_incomplete: 'it does not say who signed in, how and when',
});
const TOKEN_WHY = Object.freeze({ ...WHY, other_onty: 'for another app' });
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
function checkPersonTicket(ticket, { keys, appId, account, request }, { nowSec = Math.floor(Date.now() / 1000), aheadSec = 30 } = {}) {
    const no = (kind) => ({ ok: false, why: WHY[kind], kind });
    if (!text(appId) || !text(account) || !text(request) || !Number.isFinite(nowSec) || !Number.isFinite(aheadSec))
        return { ok: false, why: 'nothing to check it against' };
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
        return no('not_a_ticket');
    }
    const jwk = header.alg === 'RS256' && text(header.kid) ? (Array.isArray(keys) ? keys : []).find((k) => k?.kid === header.kid && k.kty === 'RSA') : null;
    if (!jwk)
        return no('key_not_published');
    let signed = false;
    try {
        signed = verify('RSA-SHA256', Buffer.from(`${pieces[0]}.${pieces[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(pieces[2], 'base64url'));
    }
    catch {
        signed = false;
    }
    if (!signed)
        return no('signature_wrong');
    if (c.iss !== ISSUER)
        return no('issuer_wrong');
    if (c.use !== 'person')
        return no('not_for_a_person');
    if (c.aud !== appId)
        return no('other_onty');
    if (c.account !== account)
        return no('other_account');
    if (c.request !== request)
        return no('other_sign_in');
    if (!Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || c.exp - c.iat !== LIFE_SEC)
        return no('life_wrong');
    if (c.iat > nowSec + aheadSec)
        return no('from_the_future');
    if (c.exp <= nowSec - aheadSec)
        return no('ended');
    if (!text(c.sub) || !text(c.email) || !text(c.jti) || !Array.isArray(c.amr) || c.amr.length !== 1 || !HOW.includes(c.amr[0]) || !Number.isSafeInteger(c.auth_time) || c.auth_time > c.iat)
        return no('person_incomplete');
    return { ok: true, person: { id: c.sub, email: c.email, account: c.account, how: c.amr[0], signedInAt: c.auth_time }, use: { request: c.request, jti: c.jti, until: c.exp + aheadSec } };
}
module.exports = { ISSUER, LIFE_SEC, WHY, TOKEN_WHY, checkPersonTicket, keyNumberOf };
