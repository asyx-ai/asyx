import { setOpenRejectReporter } from '#tunnel-core/mqtt/events/handlers.js';
export function printOpenReject({ code, reason, data }) {
    const d = data || {};
    switch (code) {
        case 'invalid_secgroup': {
            const slug = d.slug || d.secGroupSlug || 'unknown';
            process.stderr.write(`QuickPass group "${slug}" not found. Re-run \`asyx tunnel\` with a valid group.\n`);
            process.exit(1);
            return;
        }
        case 'tcp_port_out_of_block': {
            const requestedPort = d.requestedPort || d.requestedExternalPort || 'X';
            const blockStart = d.blockStart || 'A';
            const blockEnd = d.blockEnd || 'B';
            process.stderr.write(`Requested external port ${requestedPort} is outside your assigned block ${blockStart}–${blockEnd}.\n`);
            process.exit(1);
            return;
        }
        case 'tcp_port_already_in_use': {
            const requestedPort = d.requestedPort || d.requestedExternalPort || 'X';
            process.stderr.write(`External port ${requestedPort} is already in use by another active tunnel.\n`);
            process.exit(1);
            return;
        }
        case 'tcp_port_block_exhausted_for_tenant':
        case 'tcp_port_block_exhausted': {
            const blockStart = d.blockStart || 'A';
            const blockEnd = d.blockEnd || 'B';
            process.stderr.write(`All 10 ports in your block ${blockStart}–${blockEnd} are currently in use.\n`);
            process.exit(1);
            return;
        }
        case 'tcp_port_capacity_exhausted':
            process.stderr.write(`Relay TCP port capacity exhausted. Please retry later.\n`);
            process.exit(1);
            return;
        case 'tenant_tcp_lease_limit_reached': {
            const relayId = d.relayId || 'unknown';
            process.stderr.write(`Tenant TCP lease limit reached on relay ${relayId}\n`);
            process.exit(1);
            return;
        }
        case 'target_not_this_device': {
            const to = d.to || 'that address';
            const mine = d.hostname ? ` This computer serves ${d.hostname}.` : '';
            process.stderr.write(`This computer can't serve ${to}.${mine} Run the command on the computer that owns ${to}, or change --to.\n`);
            process.exit(1);
            return;
        }
        case 'external_port_mismatch': {
            process.stderr.write(`--external-port ${d.requested ?? ''} does not match this address's public port ${d.port ?? ''}. Leave --external-port out when you use --to.\n`);
            process.exit(1);
            return;
        }
        case 'lease_closed':
            return;
        case 'target_not_in_account': {
            const to = d.to || 'that address';
            process.stderr.write(`${to} is not an address of this account. Check the name, or add it in the console (asyx.ai/console/tunnel).\n`);
            process.exit(1);
            return;
        }
        case 'no_default_address': {
            const list = Array.isArray(d.addresses) && d.addresses.length ? ` Use --to with one of: ${d.addresses.join(', ')}.` : ' Add one in the console (asyx.ai/console/tunnel), then use --to.';
            process.stderr.write(`This device has no default address.${list}\n`);
            process.exit(1);
            return;
        }
        case 'app_address_only': {
            process.stderr.write(`An app can serve only its own address${d.hostname ? `, not ${d.hostname}` : ''}. Leave out --to, or run it from a device.\n`);
            process.exit(1);
            return;
        }
        case 'address_suspended': {
            const what = d.scope === 'account' ? 'This account is suspended' : `${d.hostname || 'This address'} is suspended`;
            process.stderr.write(`${what}${d.reason ? `: ${d.reason}` : ''}. Contact support@asyx.ai.\n`);
            process.exit(1);
            return;
        }
        case 'external_port_assigned_elsewhere': {
            process.stderr.write(`Port ${d.requestedPort ?? ''} belongs to ${d.address || 'another address'} of this account. Use that address with --to, release the port in the console, or pick another port.\n`);
            process.exit(1);
            return;
        }
        case 'port_pinned_to_app': {
            process.stderr.write(`Port ${d.requestedPort ?? ''} is used by the app on ${d.address || 'another address'}. Release it in the console (asyx.ai/console/tunnel) to use it for another address, or pick another port.\n`);
            process.exit(1);
            return;
        }
        case 'port_changed_retry': {
            process.stderr.write(`Port ${d.requestedPort ?? ''} changed while the tunnel was opening. Run the command again.\n`);
            process.exit(75);
            return;
        }
        case 'port_block_full': {
            const where = d.assigned && typeof d.assigned === 'object' ? Object.entries(d.assigned).map(([p, a]) => `${p} → ${a}`).join(', ') : '';
            process.stderr.write(`All 10 ${String(d.kind || '').toUpperCase()} ports of this account are assigned${where ? ` (${where})` : ''}. Release one in the console (asyx.ai/console/tunnel), then try again.\n`);
            process.exit(1);
            return;
        }
        case 'identity_inactive': {
            if (process.env.ASYX_APP_ID) {
                import('./app.js').then((m) => m.explainAppFailure(process.env.ASYX_APP_ID)).catch(() => false).then((said) => {
                    if (!said)
                        process.stderr.write('This app has been revoked or deleted. asyx app list shows its state.\n');
                    process.exit(1);
                });
                return;
            }
            process.stderr.write('This device or app has been revoked or removed from its account. Run asyx setup to set it up again.\n');
            process.exit(1);
            return;
        }
        case 'app_replaced': {
            process.stderr.write(`Another app now serves ${d.hostname || 'this address'} (it replaced this one). Revoke or delete this app in the console.\n`);
            process.exit(1);
            return;
        }
        case 'no_tunnel_plan':
        case 'protocol_not_in_plan': {
            process.stderr.write(`${d.message || (reason === 'no_tunnel_plan' ? 'This account has no tunnel plan, so it cannot use tunnels.' : `Your plan does not include ${String(d.protocol || 'this kind of').toUpperCase()} tunnels.`)}\n`);
            process.exit(1);
            return;
        }
        case 'tunnel_off': {
            process.stderr.write(`${d.message || "Tunnels are off for this computer. The account's owner can turn them on in the console's Computers page: https://www.asyx.ai/console/devices"}\n`);
            process.exit(1);
            return;
        }
        case 'quickpass_required':
        case 'quickpass_group_mismatch': {
            const host = d.hostname || 'This address';
            const group = d.group ? `"${d.group}"` : 'a QuickPass group';
            process.stderr.write(`${d.message || `${host} is protected by the QuickPass group ${group}. Name that group to open the tunnel: --secgroup ${d.group || '<group>'}`}\n`);
            process.exit(1);
            return;
        }
        case 'account_not_migrated': {
            process.stderr.write(`${d.message || 'This device is not set up for your account yet. Run asyx setup again on this computer; if that does not help, contact support@asyx.ai.'}\n`);
            process.exit(1);
            return;
        }
        default:
            process.stdout.write(`❌ Connection rejected${reason ? ` (${reason})` : ''}${typeof d.message === 'string' && d.message ? `: ${d.message}` : ''}\n`);
    }
}
setOpenRejectReporter(printOpenReject);
