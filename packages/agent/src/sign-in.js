'use strict';
const { askAsOnty } = require('./service.js');
const { AsyxAgentError, problem } = require('./errors.js');
const { checkPersonTicket, keyNumberOf } = require('./person-ticket.js');
const { publishedKeys } = require('./published-keys.js');
const PAGE = 'https://www.asyx.ai/www/onty/signin';
const filled = (v) => typeof v === 'string' && v.length > 0;
async function ask(appId, command, message, options, fields, optional = []) {
    const data = await askAsOnty({ ...options, id: appId, command, message }, 'no_answer_sign_in');
    if (data.appId !== appId || !fields.every((f) => filled(data[f])) || !Number.isFinite(Date.parse(data.expiresAt)))
        throw problem('bad_answer');
    return { appId, ...Object.fromEntries([...fields, ...optional.filter((f) => filled(data[f]))].map((f) => [f, data[f]])) };
}
async function startSignIn(appId, { requestValue, ...options } = {}) {
    const started = await ask(appId, 'sign_in_start', { requestValue }, options, ['expiresAt'], ['account']);
    return { ...started, signInAddress: `${PAGE}?${new URLSearchParams({ onty: appId, request: requestValue })}` };
}
async function exchangeSignInCode(appId, code, options = {}) {
    return ask(appId, 'sign_in_exchange', { code }, options, ['ticket', 'expiresAt']);
}
async function checkSignInTicket(ticket, { appId, account, requestValue, keys } = {}) {
    for (const [name, value] of Object.entries({ appId, account, requestValue }))
        if (!filled(value))
            throw new TypeError(`checkSignInTicket needs ${name}`);
    const number = keyNumberOf(ticket);
    const signers = keys !== undefined ? keys : number ? await publishedKeys(number) : [];
    if (!signers && keys === undefined)
        throw problem('keys_unreachable');
    const { ok, why, person, kind } = checkPersonTicket(ticket, { keys: signers, appId, account, request: requestValue });
    if (!ok)
        throw new AsyxAgentError('ticket_refused', `This ticket is not accepted: ${why}.`, { kind });
    return { ...person, signedInAt: new Date(person.signedInAt * 1000).toISOString() };
}
module.exports = { startSignIn, exchangeSignInCode, checkSignInTicket };
