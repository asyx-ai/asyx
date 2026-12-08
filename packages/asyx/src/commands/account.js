import { normalizeLabel, describeAnswer, EXIT } from '../lib/naming.js';
const CONSOLE = 'asyx.ai/console/tunnel';
async function loadCredentials() {
    const { loadAwsIotConfig } = await import('../lib/aws-iot-config.js');
    const { readFileSync } = await import('node:fs');
    const cfg = await loadAwsIotConfig();
    return { endpoint: cfg.endpoint, clientId: cfg.clientId, ca: readFileSync(cfg.caPath), cert: readFileSync(cfg.certPath), key: readFileSync(cfg.keyPath) };
}
async function defaultSend(credentials, command) {
    const { sendAccountCommand } = await import('#tunnel-core/flows/account.js');
    const { default: logger } = await import('#tunnel-core/lib/logger.js');
    return sendAccountCommand({ credentials, command, logger });
}
const REFUSALS = {
    no_tunnel_plan: 'This account has no tunnel plan, so it cannot use tunnels.',
    app_not_allowed: 'An app cannot change the account. Run this on a device, or use the console.',
    identity_inactive: 'This device has been removed from its account. Run asyx setup to set it up again.',
    identity_refused: 'The service did not accept this device\'s certificate. Run asyx setup again.',
    account_not_migrated: 'This device is not set up for your account yet. Run asyx setup again; if that does not help, contact support@asyx.ai.',
    account_changed_retry: 'The account changed at the same moment. Run the command again.',
    no_port_block: 'This account has no port block yet. Contact support@asyx.ai.',
    address_exists: 'That address is already on your account.',
};
export async function runAccountCommand(command, { json = false, send = defaultSend, credentials = loadCredentials, out = console.log, err = console.error } = {}) {
    let creds;
    try {
        creds = await credentials();
    }
    catch (e) {
        if (json)
            out(JSON.stringify({ ok: false, error: 'setup_required' }));
        else
            err('This computer is not set up yet. Run asyx setup first.');
        return EXIT.FAILED;
    }
    let r;
    try {
        r = await send(creds, command);
    }
    catch (e) {
        if (json)
            out(JSON.stringify({ ok: false, error: e.code || 'network_error', message: e.message }));
        else
            err(`Could not reach the service: ${e.message}`);
        return EXIT.FAILED;
    }
    if (json) {
        out(JSON.stringify(r));
    }
    if (r?.ok) {
        if (!json && command.type === 'address_add')
            out(`${r.address.hostname} was added to your account. Open a tunnel on it with --to ${r.address.hostname}`);
        if (!json && command.type === 'port_release')
            out(`${r.released.kind.toUpperCase()} port ${r.released.port} was released${r.released.address ? ` (it was ${r.released.address}'s)` : ''}.`);
        return EXIT.OK;
    }
    const e = r?.error || 'refused';
    if (command.type === 'address_add' && /^hostname_/.test(e)) {
        if (!json)
            err(describeAnswer({ status: e, label: command.name, hostname: `${command.name}.tunnel.asyx.ai`, suggestions: r.suggestions || [] }));
        return EXIT.NAME_UNAVAILABLE;
    }
    if (!json) {
        if (e === 'address_limit_reached')
            err(`Your plan${r.plan ? `, ${r.plan},` : ''} allows ${r.limit} ${r.limit === 1 ? 'address' : 'addresses'} and they are all in use. Delete one in the console (${CONSOLE}) first.`);
        else if (e === 'port_live')
            err(`${String(r.kind).toUpperCase()} port ${r.port} is in use by a running tunnel${r.address ? ` on ${r.address}` : ''}. Stop that tunnel first.`);
        else if (e === 'port_not_assigned')
            err(`${String(r.kind).toUpperCase()} port ${r.port} is not assigned to any of your addresses.`);
        else
            err(REFUSALS[e] || `The service refused the request (${e}).`);
    }
    return EXIT.FAILED;
}
export async function cmdNameAdd(args, opts = {}) {
    const json = args.includes('--json');
    const rest = args.filter((a) => a !== '--json');
    if (rest.length !== 1) {
        (opts.err || console.error)('Usage: asyx name add <name> [--json]');
        return EXIT.USAGE;
    }
    const label = normalizeLabel(rest[0]) || String(rest[0]).trim().toLowerCase();
    return runAccountCommand({ type: 'address_add', name: label }, { ...opts, json });
}
export async function cmdPort(argv, opts = {}) {
    const err = opts.err || console.error;
    const json = argv.includes('--json');
    const args = argv.filter((a) => a !== '--json');
    const usage = () => { err('Usage: asyx port release --tcp <port> | --udp <port> [--json]'); return EXIT.USAGE; };
    if (args[0] !== 'release' || args.length !== 3 || !['--tcp', '--udp'].includes(args[1]))
        return usage();
    const port = Number(args[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        return usage();
    return runAccountCommand({ type: 'port_release', kind: args[1].slice(2), port }, { ...opts, json });
}
