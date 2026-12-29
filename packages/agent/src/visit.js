'use strict';
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const { PassThrough, pipeline } = require('node:stream');
const { addressOf, partsOf } = require('./address.js');
const { problem } = require('./errors.js');
const { TIMEOUT_MS, visitToken, forgetVisit } = require('./token.js');
const CARD_PATH = '/.well-known/asyx-app';
const CARD_MOST = 10_000;
const CARD_MS = 10_000;
const APP_ID = /^app_[0-9A-F]{12}$/;
const METHOD = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const OWN = ['authorization', 'host', 'content-length', 'transfer-encoding'];
const HERE = [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }];
const thisComputer = (_name, options, then) => (options?.all ? then(null, HERE) : then(null, HERE[0].address, HERE[0].family));
function send(to, { method = 'GET', path = to.path, headers = {}, body, ms }) {
    return new Promise((resolve, reject) => {
        const no = () => { clearTimeout(timer); reject(problem('app_unreachable')); };
        let request;
        const timer = setTimeout(() => { no(); request?.destroy(); }, Math.max(0, ms));
        try {
            request = (to.scheme === 'https' ? https : http).request({ host: to.host.replace(/^\[|\]$/g, ''), port: to.port, method, path, agent: false,
                headers: { ...headers, host: to.address.slice(to.scheme.length + 3), ...(body !== undefined && { 'content-length': Buffer.byteLength(body) }) },
                ...(to.here ? { lookup: thisComputer, autoSelectFamily: true } : {}) });
            request.on('error', no);
            request.on('response', (answer) => { clearTimeout(timer); resolve(answer); });
            request.end(body);
        }
        catch {
            no();
        }
    });
}
async function readCard(to, deadline) {
    const until = Math.min(Date.now() + CARD_MS, deadline);
    const answer = await send(to, { path: CARD_PATH, headers: { accept: 'application/json' }, ms: until - Date.now() });
    let card;
    const timer = setTimeout(() => answer.destroy(), Math.max(0, until - Date.now()));
    try {
        if (answer.statusCode !== 200)
            throw new Error('no card');
        const pieces = [];
        let size = 0;
        for await (const piece of answer) {
            size += piece.length;
            if (size > CARD_MOST)
                throw new Error('too large');
            pieces.push(piece);
        }
        card = JSON.parse(Buffer.concat(pieces).toString('utf8'));
    }
    catch {
        card = null;
    }
    finally {
        clearTimeout(timer);
        answer.on('error', () => { });
        answer.destroy();
    }
    const address = addressOf(card?.address);
    if (typeof card?.app !== 'string' || !APP_ID.test(card.app) || address === null)
        throw problem('no_card');
    if (address !== to.address)
        throw problem('other_address');
    return card.app;
}
async function visitApp(agentId, url, { method, headers = {}, body, home = os.homedir(), timeoutMs = TIMEOUT_MS, ...options } = {}) {
    const to = partsOf(url instanceof URL ? url.href : url);
    if (!to)
        throw new TypeError('visitApp needs url as an https address, or an http one on this computer');
    const taken = Object.keys(headers).find((h) => OWN.includes(h.toLowerCase()));
    if (taken)
        throw new TypeError(`visitApp needs headers without ${taken.toLowerCase()}: it sets that one itself`);
    for (const [name, value] of Object.entries(headers))
        try {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
        }
        catch {
            throw new TypeError('visitApp needs headers with names and values that HTTP takes');
        }
    if (method !== undefined && !(typeof method === 'string' && METHOD.test(method)))
        throw new TypeError('visitApp needs method as HTTP takes it');
    if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array))
        throw new TypeError('visitApp needs body as a text or bytes');
    const deadline = Date.now() + timeoutMs;
    const { token } = await visitToken(agentId, to.address, () => readCard(to, deadline), { ...options, home, timeoutMs });
    const answer = await send(to, { method, headers: { ...headers, authorization: `Bearer ${token}` }, body, ms: deadline - Date.now() });
    if (answer.statusCode === 401)
        forgetVisit(agentId, to.address, home, token);
    const text = pipeline(answer, new PassThrough(), () => { });
    text.on('error', () => { });
    return { status: answer.statusCode, headers: { ...answer.headers }, body: text };
}
function appCard({ appId, address } = {}) {
    if (typeof appId !== 'string' || !APP_ID.test(appId))
        throw new TypeError('appCard needs appId');
    const is = addressOf(address);
    if (is === null)
        throw new TypeError('appCard needs address as an https address, or an http one on this computer');
    return { path: CARD_PATH, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ app: appId, address: is }) };
}
module.exports = { visitApp, appCard };
