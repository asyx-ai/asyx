import os from 'node:os';
import { createHash } from 'node:crypto';
export const ZONE = 'tunnel.asyx.ai';
export const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
export const NAMES_URL = process.env.ASYX_NAMES_URL || 'https://www.asyx.ai/www/names/check';
export const EXIT = { OK: 0, FAILED: 1, USAGE: 2, NAME_UNAVAILABLE: 3 };
export function normalizeLabel(input) {
    let l = String(input || '').trim().toLowerCase();
    if (l.endsWith(`.${ZONE}`))
        l = l.slice(0, -(ZONE.length + 1));
    return LABEL_RE.test(l) ? l : null;
}
export function parseSetupArgs(argv) {
    const out = { hostname: null, random: false, json: false, address: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === 'setup')
            continue;
        if (a === '--json')
            out.json = true;
        else if (a === '--random')
            out.random = true;
        else if (a === '--yes')
            out.yes = true;
        else if (a === '--onty')
            out.onty = true;
        else if (a === '--hostname' || a.startsWith('--hostname=')) {
            const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
            if (!v)
                return { error: '--hostname needs a name, for example --hostname orders-api' };
            const label = normalizeLabel(v);
            if (!label)
                return { error: `"${v}" is not a valid name: use 3-30 characters a-z, 0-9 and hyphens, starting and ending with a letter or digit` };
            out.hostname = label;
        }
        else if (a === '--address' || a.startsWith('--address=')) {
            const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
            if (!v)
                return { error: '--address needs one of your addresses, for example --address orders-api' };
            const label = normalizeLabel(v);
            if (!label)
                return { error: `"${v}" is not a valid address name` };
            out.address = label;
        }
        else
            return { error: `unknown option ${a}` };
    }
    if ([out.hostname, out.random, out.address].filter(Boolean).length > 1)
        return { error: 'use one of --hostname, --random or --address' };
    return out;
}
export function approvalUrl(base, { clientId, ticket, hostname, random, address, onty, system, machine = os.hostname() }) {
    const q = new URLSearchParams({ clientId, ticket, v: '2' });
    if (machine)
        q.set('machine', String(machine).slice(0, 64));
    if (hostname)
        q.set('hostname', hostname);
    if (random)
        q.set('random', '1');
    if (address)
        q.set('address', address);
    if (onty)
        q.set('onty', '1');
    if (system)
        q.set('system', String(system).slice(0, 32));
    return `${base}?${q.toString()}`;
}
export async function checkName(label, { fetchImpl = fetch, url = NAMES_URL } = {}) {
    const res = await fetchImpl(`${url}?label=${encodeURIComponent(label)}`, { headers: { accept: 'application/json' } });
    if (res.status === 429) {
        const e = new Error('too many name checks, try again in a minute');
        e.code = 'rate_limited';
        throw e;
    }
    if (!res.ok) {
        const e = new Error(`name check failed (HTTP ${res.status})`);
        e.code = 'service_error';
        throw e;
    }
    return res.json();
}
const REASONS = {
    hostname_taken: 'is taken',
    hostname_reserved: 'is reserved',
    hostname_cooling_down: 'was released recently and is not available yet',
    hostname_invalid: 'is not a valid name',
};
export function describeAnswer(a) {
    if (a.status === 'available')
        return `${a.hostname} is available`;
    const name = a.hostname || a.label;
    const s = a.suggestions?.length ? ` Try: ${a.suggestions.join(', ')}` : '';
    return `${name} ${REASONS[a.status] || 'is not available'}.${s}`;
}
export const SETUP_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export function setupCode(ticket) {
    const h = createHash("sha256").update(`asyx-setup-code|${ticket}`).digest();
    let s = "";
    for (let i = 0; i < 6; i++)
        s += SETUP_CODE_ALPHABET[h[i] % SETUP_CODE_ALPHABET.length];
    return `${s.slice(0, 3)}-${s.slice(3)}`;
}
export const normalizeCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
