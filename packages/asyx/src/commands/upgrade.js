import { CHANNELS, VERSION_RE } from '../lib/release-signature.js';
import { upgradeNow } from '../lib/upgrade.js';
export const USAGE = `Usage: asyx upgrade [<version> | stable | latest] [--dry-run]
       asyx upgrade --back [--dry-run]      the version before this one
       asyx upgrade --auto on|off           whether asyx upgrades by itself`;
export function parseUpgradeArgs(argv) {
    const want = {};
    let dryRun = false;
    let words = 0;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--dry-run') {
            dryRun = true;
            continue;
        }
        words++;
        if (a === '--back')
            want.back = true;
        else if (a === '--auto') {
            const v = argv[++i];
            if (!['on', 'off'].includes(v))
                return { error: 'Say --auto on or --auto off.' };
            want.auto = v === 'on';
        }
        else if (CHANNELS.includes(a))
            want.channel = a;
        else if (VERSION_RE.test(a))
            want.version = a;
        else
            return { error: `asyx upgrade does not know ${a}.` };
    }
    return words > 1 ? { error: 'Give one of them.' } : { want, dryRun };
}
export default async function cmdUpgrade(argv, { out = console.log, err = console.error, ...over } = {}) {
    const { want, dryRun, error } = parseUpgradeArgs(argv);
    if (error) {
        err(`${error}\n${USAGE}`);
        return 2;
    }
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]])
        process.once(signal, () => process.exit(code));
    try {
        out(await upgradeNow(want, { dryRun, say: out, ...over }));
        return 0;
    }
    catch (e) {
        err(e.message);
        return 1;
    }
}
