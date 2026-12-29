'use strict';
const { createPublicKey, verify } = require('node:crypto');
const { addressOf } = require('./address.js');
const { AsyxAgentError, problem } = require('./errors.js');
const { ISSUER, TOKEN_WHY, keyNumberOf } = require('./person-ticket.js');
const { publishedKeys } = require('./published-keys.js');
const filled = (v) => typeof v === 'string' && v.length > 0;
const decode = (text) => { if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1)
    throw new Error('no base64url'); return Buffer.from(text, 'base64url'); };
const part = (text) => { try {
    const v = JSON.parse(decode(text).toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}
catch {
    return null;
} };
function whyNot(pieces, header, c, { keys, appId, address }) {
    if (!header || !c)
        return 'not_a_token';
    const jwk = pieces.length === 3 && header.alg === 'RS256' && filled(header.kid) ? keys.find((k) => k?.kid === header.kid && k.kty === 'RSA') : null;
    if (!jwk)
        return 'key_not_published';
    let signed = false;
    try {
        signed = verify('RSA-SHA256', Buffer.from(`${pieces[0]}.${pieces[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), decode(pieces[2]));
    }
    catch {
        signed = false;
    }
    if (!signed)
        return 'signature_wrong';
    if (c.iss !== ISSUER)
        return 'issuer_wrong';
    if (c.use !== 'agent')
        return 'not_for_an_agent';
    if (c.aud !== appId)
        return 'other_onty';
    const hasDoor = Object.hasOwn(c, 'door');
    if (hasDoor && address === null)
        return 'address_not_named';
    if (!hasDoor && address !== null)
        return 'address_missing';
    if (hasDoor && c.door !== address)
        return 'other_address';
    return typeof c.exp === 'number' && c.exp * 1000 > Date.now() ? null : 'ended';
}
async function checkAgentToken(token, { appId, address, keys } = {}) {
    if (!filled(appId))
        throw new TypeError('checkAgentToken needs appId');
    const own = address === undefined ? null : addressOf(address);
    if (address !== undefined && own === null)
        throw new TypeError("checkAgentToken needs address as the app's own https address, or an http one on this computer");
    const pieces = String(token).split('.');
    if (pieces.length === 2)
        pieces.push('');
    const number = keyNumberOf(pieces.join('.'));
    const signers = keys !== undefined ? keys : number ? await publishedKeys(number) : [];
    if (!signers)
        throw problem('keys_unreachable');
    const c = part(pieces[1] ?? '');
    const kind = whyNot(pieces, part(pieces[0]), c, { keys: signers, appId, address: own });
    if (kind)
        throw new AsyxAgentError('token_refused', `This token is not accepted: ${TOKEN_WHY[kind]}.`, { kind });
    const said = Object.fromEntries(['name', 'home', 'slug'].filter((k) => filled(c[k])).map((k) => [k, c[k]]));
    return { agentId: c.sub, appId: c.aud, account: c.account, computerId: c.computer, ...said, sameAccount: c.same_account === true };
}
module.exports = { checkAgentToken };
