export const KINDS = Object.freeze(['tunnel', 'account']);
const APP_INACTIVE = 'This app has been revoked or deleted. asyx app list shows its state.';
const COMPUTER_INACTIVE = 'This device or app has been revoked or removed from its account. Run asyx setup to set it up again.';
const portOf = (d) => d.requestedPort || d.requestedExternalPort || 'X';
const blockFull = (d) => `All 10 ports in your block ${d.blockStart || 'A'}–${d.blockEnd || 'B'} are currently in use.`;
const quickpass = (d) => d.message || `${d.hostname || 'This address'} is protected by the QuickPass group ${d.group ? `"${d.group}"` : 'a QuickPass group'}. Name that group to open the tunnel: --secgroup ${d.group || '<group>'}`;
const noPlan = (d, reason) => d.message || (reason === 'no_tunnel_plan' ? 'This account has no tunnel plan, so it cannot use tunnels.' : `Your plan does not include ${String(d.protocol || 'this kind of').toUpperCase()} tunnels.`);
export const SENTENCES = Object.freeze({
    invalid_secgroup: (d) => `QuickPass group "${d.slug || d.secGroupSlug || 'unknown'}" not found. Re-run \`asyx tunnel\` with a valid group.`,
    tcp_port_out_of_block: (d) => `Requested external port ${portOf(d)} is outside your assigned block ${d.blockStart || 'A'}–${d.blockEnd || 'B'}.`,
    tcp_port_already_in_use: (d) => `External port ${portOf(d)} is already in use by another active tunnel.`,
    tcp_port_block_exhausted_for_tenant: blockFull,
    tcp_port_block_exhausted: blockFull,
    tcp_port_capacity_exhausted: () => 'Relay TCP port capacity exhausted. Please retry later.',
    tenant_tcp_lease_limit_reached: (d) => `Tenant TCP lease limit reached on relay ${d.relayId || 'unknown'}`,
    target_not_this_device: (d) => {
        const to = d.to || 'that address';
        return `This computer can't serve ${to}.${d.hostname ? ` This computer serves ${d.hostname}.` : ''} Run the command on the computer that owns ${to}, or change --to.`;
    },
    external_port_mismatch: (d) => `--external-port ${d.requested ?? ''} does not match this address's public port ${d.port ?? ''}. Leave --external-port out when you use --to.`,
    target_not_in_account: (d) => `${d.to || 'that address'} is not an address of this account. Check the name, or add it in the console (asyx.ai/console/tunnel).`,
    no_default_address: (d) => `This device has no default address.${Array.isArray(d.addresses) && d.addresses.length ? ` Use --to with one of: ${d.addresses.join(', ')}.` : ' Add one in the console (asyx.ai/console/tunnel), then use --to.'}`,
    app_address_only: (d) => `An app can serve only its own address${d.hostname ? `, not ${d.hostname}` : ''}. Leave out --to, or run it from a device.`,
    address_suspended: (d) => `${d.scope === 'account' ? 'This account is suspended' : `${d.hostname || 'This address'} is suspended`}${d.reason ? `: ${d.reason}` : ''}. Contact support@asyx.ai.`,
    external_port_assigned_elsewhere: (d) => `Port ${d.requestedPort ?? ''} belongs to ${d.address || 'another address'} of this account. Use that address with --to, release the port in the console, or pick another port.`,
    port_pinned_to_app: (d) => `Port ${d.requestedPort ?? ''} is used by the app on ${d.address || 'another address'}. Release it in the console (asyx.ai/console/tunnel) to use it for another address, or pick another port.`,
    port_changed_retry: (d) => `Port ${d.requestedPort ?? ''} changed while the tunnel was opening. Run the command again.`,
    port_block_full: (d) => {
        const where = d.assigned && typeof d.assigned === 'object' ? Object.entries(d.assigned).map(([p, a]) => `${p} → ${a}`).join(', ') : '';
        return `All 10 ${String(d.kind || '').toUpperCase()} ports of this account are assigned${where ? ` (${where})` : ''}. Release one in the console (asyx.ai/console/tunnel), then try again.`;
    },
    identity_inactive: (d) => (d.app ? APP_INACTIVE : COMPUTER_INACTIVE),
    app_replaced: (d) => `Another app now serves ${d.hostname || 'this address'} (it replaced this one). Revoke or delete this app in the console.`,
    no_tunnel_plan: noPlan,
    protocol_not_in_plan: noPlan,
    tunnel_off: (d) => d.message || "Tunnels are off for this computer. The account's owner can turn them on in the console's Computers page: https://www.asyx.ai/console/devices",
    quickpass_required: quickpass,
    quickpass_group_mismatch: quickpass,
    account_not_migrated: (d) => d.message || 'This device is not set up for your account yet. Run asyx setup again on this computer; if that does not help, contact support@asyx.ai.',
});
export const plainRefusal = (d, reason) => `❌ Connection rejected${reason ? ` (${reason})` : ''}${typeof d.message === 'string' && d.message ? `: ${d.message}` : ''}`;
export const PLAIN = Object.freeze([
    'address_gone', 'customer_inactive', 'domain_inactive', 'domain_invalid', 'domain_not_found', 'grace_window_expired',
    'http_block_not_assigned', 'http_relay_unavailable', 'invalid_lease', 'invalid_port_range', 'invalid_protocol', 'invalid_target',
    'invalid_tunnelmode', 'issuer_unavailable', 'jwt_mint_failed', 'lease_creation_failed', 'lease_expired', 'protocol_mismatch', 'protocol_unknown',
    'service_unavailable_try_again_later', 'tcp_block_not_assigned', 'tcp_external_port_in_use', 'tcp_not_enabled',
    'tcp_port_force_close_failed', 'tcp_relay_mismatch', 'tcp_relay_unavailable', 'tunnelmode_mismatch', 'udp_block_not_assigned',
    'udp_external_port_invalid', 'udp_port_block_exhausted_for_tenant', 'udp_port_force_close_failed', 'udp_relay_mismatch',
    'udp_relay_unavailable', 'unknown_lease',
]);
export const SILENT = Object.freeze(['lease_closed']);
export function inUseSentence(d = {}, { since = null, rerun = null } = {}) {
    const kind = String(d.kind || 'this').toUpperCase();
    const where = d.sameComputer ? 'this computer' : (d.machine ? `${d.machine}` : 'another connection');
    const serving = d.localPort ? ` (serving localhost:${d.localPort})` : '';
    const lines = [
        `${d.hostname || 'This address'} already has a${kind === 'HTTP' ? 'n' : ''} ${kind} tunnel from ${where}${since ? ` since ${since}` : ''}${serving}.`,
        `One address runs one ${kind} tunnel at a time.`,
    ];
    if (d.sameComputer)
        lines.push('Stop that tunnel first, or add --replace to take over.');
    else
        lines.push('If you moved this address on purpose, add --replace to take over. If that computer just lost its network, the address frees up within a minute; add --wait to keep trying.');
    if (rerun)
        lines.push(`  ${rerun} --replace`);
    return lines.join('\n');
}
export const reopenRefused = (code) => `The tunnel's lease was closed and reopening it was refused (${code || 'refused'}).`;
const NAME_REASONS = {
    hostname_taken: 'is taken',
    hostname_reserved: 'is reserved',
    hostname_cooling_down: 'was released recently and is not available yet',
    hostname_invalid: 'is not a valid name',
};
export function nameSentence(a) {
    const s = a.suggestions?.length ? ` Try: ${a.suggestions.join(', ')}` : '';
    return `${a.hostname || a.label} ${NAME_REASONS[a.status] || 'is not available'}.${s}`;
}
const CONSOLE = 'asyx.ai/console/tunnel';
const nameRefused = (d, code) => nameSentence({ status: code, label: d.label, hostname: `${d.label}.tunnel.asyx.ai`, suggestions: d.suggestions || [] });
export const ACCOUNT_SENTENCES = Object.freeze({
    no_tunnel_plan: () => 'This account has no tunnel plan, so it cannot use tunnels.',
    app_not_allowed: () => 'An app cannot change the account. Run this on a device, or use the console.',
    identity_inactive: () => 'This device has been removed from its account. Run asyx setup to set it up again.',
    identity_refused: () => 'The service did not accept this device\'s certificate. Run asyx setup again.',
    account_not_migrated: () => 'This device is not set up for your account yet. Run asyx setup again; if that does not help, contact support@asyx.ai.',
    account_changed_retry: () => 'The account changed at the same moment. Run the command again.',
    no_port_block: () => 'This account has no port block yet. Contact support@asyx.ai.',
    address_exists: () => 'That address is already on your account.',
    address_limit_reached: (d) => `Your plan${d.plan ? `, ${d.plan},` : ''} allows ${d.limit} ${d.limit === 1 ? 'address' : 'addresses'} and they are all in use. Delete one in the console (${CONSOLE}) first.`,
    port_live: (d) => `${String(d.kind).toUpperCase()} port ${d.port} is in use by a running tunnel${d.address ? ` on ${d.address}` : ''}. Stop that tunnel first.`,
    port_not_assigned: (d) => `${String(d.kind).toUpperCase()} port ${d.port} is not assigned to any of your addresses.`,
    hostname_taken: nameRefused,
    hostname_reserved: nameRefused,
    hostname_cooling_down: nameRefused,
    hostname_invalid: nameRefused,
});
export const ACCOUNT_PLAIN = Object.freeze(['tunnel_off', 'bad_request', 'unknown_command']);
export function accountSentence(code, d = {}) {
    if (/^hostname_/.test(code)) {
        if (d.op === 'address_add')
            return nameRefused(d, code);
    }
    else if (Object.hasOwn(ACCOUNT_SENTENCES, code))
        return ACCOUNT_SENTENCES[code](d);
    return `The service refused the request (${code}).`;
}
const FAILED = Object.freeze({
    address_in_use: (d) => `❌ ${inUseSentence(d, { since: utc(d.since) })}`,
    client_update_required: (d) => `❌ ${d.msg || 'Command failed'}`,
    setup_required: (d) => `❌ Please run "asyx setup"${d.reason ? ` (${d.reason})` : ''}`,
});
const utc = (iso) => {
    const t = new Date(iso ?? NaN);
    return Number.isNaN(t.getTime()) ? null : `${t.toISOString().slice(0, 10)} ${t.toISOString().slice(11, 16)} UTC`;
};
export function sentenceFor(reason, data = {}, { kind = 'tunnel', reopens = false } = {}) {
    const code = String(reason || 'refused').toLowerCase();
    const d = data || {};
    if (kind === 'account')
        return { code, sentence: accountSentence(String(reason || 'refused'), d) };
    if (SILENT.includes(code))
        return { code, silent: true };
    if (reopens && code === 'address_in_use')
        return { code, sentence: reopenRefused(code) };
    const own = [SENTENCES, FAILED].find((all) => Object.hasOwn(all, code));
    return { code, sentence: own ? own[code](d, reason) : plainRefusal(d, reason) };
}
export const isKnown = (code, kind = 'tunnel') => (kind === 'account' ? Object.hasOwn(ACCOUNT_SENTENCES, code) || ACCOUNT_PLAIN.includes(code)
    : Object.hasOwn(SENTENCES, code) || Object.hasOwn(FAILED, code) || PLAIN.includes(code) || SILENT.includes(code));
