import { RefusedError } from '../errors.js';
const RELAY_DOMAIN = '.tunnel.asyx.ai';
export const RELAY_ADDRESS_REFUSED = 'relay_address_refused';
let originsForTests = new Set();
function problem(u) {
    if (u.protocol !== 'wss:')
        return 'scheme';
    if (u.username || u.password)
        return 'user';
    if (u.port)
        return 'port';
    if (!u.hostname.endsWith(RELAY_DOMAIN) || !u.hostname.split('.').every(Boolean))
        return 'host';
    if (u.hash)
        return 'fragment';
    return null;
}
export function checkedRelayAddress(address) {
    let u = null;
    try {
        u = new URL(address);
    }
    catch { }
    const reason = u ? problem(u) : 'unreadable';
    if (u && (!reason || (!u.username && !u.password && originsForTests.has(`${u.protocol}//${u.host}`))))
        return u.href;
    throw new RefusedError(RELAY_ADDRESS_REFUSED, 'The tunnel service sent an address that is not an Asyx relay, so nothing was connected to it.', { details: { reason, host: u ? u.hostname.slice(0, 253) : null } });
}
export function setRelayAddressesForTests(origins) {
    originsForTests = new Set((origins || []).map((o) => { const u = new URL(o); return `${u.protocol}//${u.host}`; }));
}
