import { clockErrorFor } from '#tunnel-core/lib/server-clock.js';
export function clockLine(error, command = 'asyx') {
    const clock = clockErrorFor(error);
    if (!clock)
        return null;
    return `${clock.message} ${clock.details.certain ? 'Set' : 'Check'} the date and time, then run ${command} again.`;
}
export function exitForClock(error) {
    const line = clockLine(error);
    if (!line)
        return;
    process.stderr.write(`❌ ${line}\n`);
    process.exit(1);
}
