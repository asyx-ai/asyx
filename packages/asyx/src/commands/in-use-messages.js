import { setReplacedReporter } from '#tunnel-core/mqtt/events/handlers.js';
export const EXIT_IN_USE = 75;
export const tunnelOutput = { json: false, kindFlag: null, rerun: null };
function clock(iso) {
    if (!iso)
        return null;
    const t = new Date(iso);
    if (Number.isNaN(t.getTime()))
        return null;
    const hm = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return t.toDateString() === new Date().toDateString() ? hm : `${t.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${hm}`;
}
export function inUseText(d = {}, { rerun = null } = {}) {
    const kind = String(d.kind || 'this').toUpperCase();
    const where = d.sameComputer ? 'this computer' : (d.machine ? `${d.machine}` : 'another connection');
    const since = clock(d.since);
    const serving = d.localPort ? ` (serving localhost:${d.localPort})` : '';
    const addr = d.hostname || 'This address';
    const lines = [
        `${addr} already has a${kind === 'HTTP' ? 'n' : ''} ${kind} tunnel from ${where}${since ? ` since ${since}` : ''}${serving}.`,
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
export function exitInUse(d = {}) {
    if (tunnelOutput.json) {
        process.stdout.write(JSON.stringify({ error: 'address_in_use', kind: d.kind ?? null, hostname: d.hostname ?? null, since: d.since ?? null, machine: d.machine ?? null, sameComputer: d.sameComputer === true, localPort: d.localPort ?? null, retryable: true }) + '\n');
    }
    else {
        process.stderr.write(`❌ ${inUseText(d, { rerun: tunnelOutput.rerun })}\n`);
    }
    process.exit(EXIT_IN_USE);
}
let lastWaitKey = '';
export function printWaiting({ details = {}, delayMs, sameComputer }) {
    const key = `${sameComputer}|${details.machine}|${details.since}`;
    if (key === lastWaitKey)
        return;
    lastWaitKey = key;
    if (sameComputer)
        process.stdout.write('⏳ Waiting for the previous tunnel on this computer to close…\n');
    else
        process.stdout.write(`⏳ ${details.hostname || 'The address'} is in use by ${details.machine || 'another connection'}; trying again every ${Math.round(delayMs / 1000)} s (--wait). Press Ctrl+C to stop.\n`);
}
export function replacedText(r = {}) {
    const at = clock(r.at) || 'just now';
    const kind = r.kind ? String(r.kind).toUpperCase() + ' ' : '';
    const by = r.by ? ` from ${r.by}` : '';
    return `This ${kind}tunnel was taken over at ${at} by a new tunnel${by} for the same address (--replace). It has stopped and will not reconnect.`;
}
setReplacedReporter((r) => {
    if (tunnelOutput.json)
        process.stdout.write(JSON.stringify({ error: 'replaced', kind: r.kind ?? null, at: r.at ?? null, by: r.by ?? null }) + '\n');
    else
        process.stderr.write(`❌ ${replacedText(r)}\n`);
    process.exit(EXIT_IN_USE);
});
