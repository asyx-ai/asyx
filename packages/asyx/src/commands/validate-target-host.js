import dns from 'node:dns';
import { promisify } from 'node:util';
const dnsLookup = promisify(dns.lookup);
export async function validateTargetHost(targetHost) {
    const normalizedHost = targetHost.toLowerCase().trim();
    if (normalizedHost === '127.0.0.1' || normalizedHost === '::1' || normalizedHost === 'localhost') {
        return { isLoopback: true, resolvedIPs: [normalizedHost] };
    }
    try {
        const resolve4 = promisify(dns.resolve4);
        const resolve6 = promisify(dns.resolve6);
        const ipv4Addresses = [];
        const ipv6Addresses = [];
        try {
            const v4 = await resolve4(normalizedHost, { all: true });
            ipv4Addresses.push(...v4.map(addr => addr.address));
        }
        catch (e) {
        }
        try {
            const v6 = await resolve6(normalizedHost, { all: true });
            ipv6Addresses.push(...v6.map(addr => addr.address));
        }
        catch (e) {
        }
        const allResolved = [...ipv4Addresses, ...ipv6Addresses];
        if (allResolved.length === 0) {
            return { isLoopback: false, resolvedIPs: [] };
        }
        const loopbackIPs = ['127.0.0.1', '::1'];
        const isAllLoopback = allResolved.every(ip => {
            if (loopbackIPs.includes(ip))
                return true;
            if (ip.startsWith('127.'))
                return true;
            if (ip === '::1' || ip.toLowerCase() === '::1')
                return true;
            return false;
        });
        return { isLoopback: isAllLoopback, resolvedIPs: allResolved };
    }
    catch (error) {
        throw new Error(`DNS resolution failed for "${targetHost}": ${error.message}`);
    }
}
