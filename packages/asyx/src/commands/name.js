import { checkName, describeAnswer, normalizeLabel, EXIT } from '../lib/naming.js';
export default async function cmdName(argv, { fetchImpl = fetch, out = console.log, err = console.error } = {}) {
    if (argv[0] === 'add') {
        const { cmdNameAdd } = await import('./account.js');
        return cmdNameAdd(argv.slice(1), { out, err });
    }
    const json = argv.includes('--json');
    const args = argv.filter((a) => a !== '--json');
    if (args[0] !== 'check' || !args[1] || args.length > 2) {
        err('Usage: asyx name check <name> [--json]\n       asyx name add <name> [--json]');
        return EXIT.USAGE;
    }
    const raw = args[1];
    const label = normalizeLabel(raw) || String(raw).trim().toLowerCase();
    try {
        const answer = await checkName(label, { fetchImpl });
        out(json ? JSON.stringify(answer) : describeAnswer(answer));
        return answer.status === 'available' ? EXIT.OK : EXIT.NAME_UNAVAILABLE;
    }
    catch (e) {
        if (json)
            out(JSON.stringify({ label, status: 'error', error: e.code || 'network_error', message: e.message }));
        else
            err(`Could not check the name: ${e.message}`);
        return EXIT.FAILED;
    }
}
