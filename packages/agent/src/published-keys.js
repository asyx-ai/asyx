'use strict';
const https = require('node:https');
const ADDRESS = 'https://agents.asyx.ai/.well-known/jwks.json';
const KEEP_MS = 3_600_000;
const AGAIN_MS = 10_000;
const READ_MS = 10_000;
const MOST = 200_000;
let held = null;
let last = null;
let reading = null;
const since = (at) => (Date.now() >= at ? Date.now() - at : Infinity);
async function read() {
    const answer = await new Promise((resolve, reject) => {
        https.get(ADDRESS, { agent: false, signal: AbortSignal.timeout(READ_MS), headers: { accept: 'application/json' } }, resolve).on('error', reject);
    });
    let body = '';
    answer.setEncoding('utf8');
    for await (const more of answer) {
        body += more;
        if (answer.statusCode !== 200 || body.length > MOST)
            throw new Error('not the keys');
    }
    const keys = answer.statusCode === 200 ? JSON.parse(body).keys.filter((k) => k?.kty === 'RSA' && typeof k.kid === 'string' && k.kid) : [];
    if (!keys.length)
        throw new Error('not the keys');
    return keys;
}
async function publishedKeys(number) {
    const fresh = () => held !== null && since(held.at) < KEEP_MS;
    if (fresh() && held.keys.some((k) => k.kid === number))
        return held.keys;
    if (!reading && (!last || since(last.at) >= AGAIN_MS)) {
        const mine = { at: Date.now(), failed: true };
        last = mine;
        reading = read().then((keys) => { held = { keys, at: Date.now() }; mine.failed = false; }, () => { }).finally(() => { reading = null; });
    }
    if (!reading)
        return null;
    await reading;
    return fresh() && !last.failed ? held.keys : null;
}
module.exports = { ADDRESS, publishedKeys };
