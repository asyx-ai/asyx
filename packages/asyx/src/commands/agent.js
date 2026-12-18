import { EXIT } from '../lib/naming.js';
import { keepPrivate } from '../lib/private-modes.js';
const USAGE = 'Usage: asyx agent create [--name <name>] [--json]';
const STATUS_USAGE = 'Usage: asyx status [--json]';
function parse(args, withName) {
    const o = { json: false };
    for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '--json')
            o.json = true;
        else if (withName && args[i] === '--name') {
            const v = args[i += 1];
            if (v === undefined || v.startsWith('--'))
                return { error: '--name needs a value' };
            o.name = v;
        }
        else
            return { error: `unknown argument ${args[i]}` };
    }
    return o;
}
const waiting = (err) => ({ seconds, ontyPlan }) => err(ontyPlan === 'yes'
    ? `Agents are off for this computer: turn them on for it on the Computers page of the Asyx console. If you just turned them on, this takes a moment: trying for ${seconds} more seconds…`
    : `Agents look off for this computer. If you just turned them on, this takes a moment: trying for ${seconds} more seconds…`);
export async function cmdAgentCreate(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args, true);
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { createAgent } = await import('@asyx/agent');
    try {
        const agent = await createAgent({ name: o.name, home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, agentId: agent.id, name: agent.name, computerId: agent.computerId, dir: agent.dir }));
        else
            out(`${agent.name} created (${agent.id}).\nIts key and certificate: ${agent.dir} (only on this computer)`);
        return EXIT.OK;
    }
    catch (e) {
        if (o.json)
            out(JSON.stringify({ ok: false, error: e.code || 'failed', ...(e.reason ? { reason: e.reason } : {}), message: e.message }));
        else
            err(e.message);
        return EXIT.FAILED;
    }
}
const WORDS = { yes: 'yes', no: 'no', unknown: 'not known' };
export async function cmdStatus(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args, false);
    if (o.error) {
        err(`${o.error}\n${STATUS_USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { computerStatus } = await import('@asyx/agent');
    const s = await computerStatus({ home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
    const asked = s.error && s.approved === 'unknown' ? EXIT.FAILED : EXIT.OK;
    if (o.json) {
        out(JSON.stringify(s));
        return asked;
    }
    if (!s.setUp) {
        out('This computer is not set up yet. Run asyx setup.');
        return EXIT.OK;
    }
    out(`Computer:              ${s.computerId}\nApproved:              ${WORDS[s.approved]}\nAgents on:             ${WORDS[s.agents]}\nOnty plan:             ${WORDS[s.ontyPlan]}`);
    if (s.error)
        err(s.error.message);
    else if (s.approved === 'yes' && s.ontyPlan === 'no')
        out(s.ontyPlanMessage || 'Agents are not enabled for your account.');
    else if (s.approved === 'yes' && s.agents === 'no' && s.ontyPlan === 'yes')
        out('Turn Agents on for this computer on the Computers page of the Asyx console.');
    else if (s.approved === 'yes' && s.agents === 'no')
        out('Turn Agents on for this computer in the Asyx console.');
    return asked;
}
export default async function cmdAgent(argv, opts) {
    const [sub, ...rest] = argv;
    if (sub === 'create')
        return cmdAgentCreate(rest, opts);
    (opts?.err || console.error)(USAGE);
    return EXIT.USAGE;
}
