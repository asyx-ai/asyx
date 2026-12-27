import { normalizeLabel, EXIT } from '../lib/naming.js';
import { accountSentence } from '../lib/refusal-sentences.js';
async function loadCredentials() {
    const { loadAwsIotConfig } = await import('../lib/aws-iot-config.js');
    const { credentialsFor } = await import('../lib/keys.js');
    const cfg = await loadAwsIotConfig();
    return credentialsFor(cfg);
}
async function defaultSend(credentials, command) {
    const { sendAccountCommand } = await import('#tunnel-core/flows/account.js');
    const { default: logger } = await import('#tunnel-core/lib/logger.js');
    return sendAccountCommand({ credentials, command, logger });
}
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
    if (!json)
        err(accountSentence(e, { ...r, op: command.type, label: command.name }));
    if (command.type === 'address_add' && /^hostname_/.test(e))
        return EXIT.NAME_UNAVAILABLE;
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
