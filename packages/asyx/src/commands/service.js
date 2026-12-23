import { EXIT } from '../lib/naming.js';
import { keepPrivate } from '../lib/private-modes.js';
import { cmdNewCertificate, failed, parse, waiting } from './agent.js';
const USAGE = 'Usage: asyx service create --ref <id> [--name <name>] [--json]\n       asyx service list [--json]\n       asyx service renew <id> [--json]\n       asyx service rekey <id> [--json]';
const STATE = { made: 'made', not_finished: 'not finished' };
export async function cmdServiceCreate(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args, ['ref', 'name']);
    if (!o.error && !o.ref)
        o.error = "--ref is needed: Onty's own id for this installation";
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { createService } = await import('@asyx/agent');
    try {
        const onty = await createService({ ref: o.ref, name: o.name, home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, serviceId: onty.id, ref: onty.ref, name: onty.name, computerId: onty.computerId, dir: onty.dir, agents: onty.agents }));
        else {
            out(`Onty has its identity on this computer: ${onty.name} (${onty.id}).\nIts key and certificate: ${onty.dir} (only on this computer)`);
            if (onty.agents.length)
                out(`Agents that belong to it: ${onty.agents.join(', ')}`);
        }
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err });
    }
}
export async function cmdServiceList(args, { home, transport, timeoutMs, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { listServices } = await import('@asyx/agent');
    const services = (await listServices({ home, transport, timeoutMs })).map(({ id, ...s }) => ({ serviceId: id, ...s }));
    if (o.json)
        out(JSON.stringify({ ok: true, services }));
    else if (!services.length)
        out('No Onty identity on this computer. asyx service create --ref <id> makes one.');
    else
        for (const s of services)
            out(`${s.serviceId}  ${s.name ?? '-'}  ref ${s.ref}  ${STATE[s.state]}`);
    return EXIT.OK;
}
export default async function cmdService(argv, opts) {
    const [sub, ...rest] = argv;
    if (sub === 'create')
        return cmdServiceCreate(rest, opts);
    if (sub === 'list')
        return cmdServiceList(rest, opts);
    if (sub === 'renew' || sub === 'rekey')
        return cmdNewCertificate('service', sub, USAGE, rest, opts);
    (opts?.err || console.error)(USAGE);
    return EXIT.USAGE;
}
