import { EXIT } from '../lib/naming.js';
import { keepPrivate } from '../lib/private-modes.js';
const USAGE = 'Usage: asyx agent create [--name <name>] [--app <id>] [--request-id <id>] [--json]\n       asyx agent list [--json]\n       asyx agent renew <id> [--json]\n       asyx agent rekey <id> [--json]';
const STATUS_USAGE = 'Usage: asyx status [--json]';
export function parse(args, valued = []) {
    const o = { json: false };
    for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '--json')
            o.json = true;
        else if (valued.includes(args[i].slice(2)) && args[i].startsWith('--')) {
            const option = args[i].slice(2);
            const v = args[i += 1];
            if (v === undefined || v.startsWith('--'))
                return { error: `--${option} needs a value` };
            o[option] = v;
        }
        else
            return { error: `unknown argument ${args[i]}` };
    }
    return o;
}
export const waiting = (err) => ({ seconds, ontyPlan }) => err(ontyPlan === 'yes'
    ? `Agents are off for this computer: turn them on for it on the Computers page of the Asyx console. If you just turned them on, this takes a moment: trying for ${seconds} more seconds…`
    : `Agents look off for this computer. If you just turned them on, this takes a moment: trying for ${seconds} more seconds…`);
export function partBCode(e) {
    if (e.asyxCode)
        return e.asyxCode;
    if (e.reason === 'app_exists')
        return 'app_exists';
    return { not_approved: 'not_an_active_computer', bad_answer: 'internal_error' }[e.code] || e.code || 'internal_error';
}
export function failed(e, json, { out, err }, partB = false) {
    const { appId, ontys, computerId, computerName, limit, plan } = e;
    const error = partB ? partBCode(e) : e.code || 'failed';
    const reason = e.reason && e.reason !== error ? { reason: e.reason } : {};
    const approval = partB && e.link ? { link: e.link, code: e.approvalCode } : {};
    if (json)
        out(JSON.stringify({ ok: false, error, ...reason, message: e.message, ...approval, ...(partB ? { limit, plan } : {}), appId, ontys, computerId, computerName }));
    else
        err([e.message, ...(e.link ? [`  ${e.link}`, ...(e.approvalCode ? [`  code ${e.approvalCode}`] : [])] : []), ...(e.code === 'app_needed' && Array.isArray(ontys) ? ontys.map((s) => `  ${s.appId}  ${s.name}`) : [])].join('\n'));
    return EXIT.FAILED;
}
export async function cmdAgentCreate(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args, ['name', 'app', 'request-id']);
    const requestId = o['request-id'];
    if (!o.error && requestId !== undefined && !/^[A-Za-z0-9_.:-]{1,80}$/.test(requestId))
        o.error = '--request-id has 1 to 80 letters, digits, dots, colons, hyphens or underscores';
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { createAgent } = await import('@asyx/agent');
    try {
        const agent = await createAgent({ name: o.name, app: o.app, ...(requestId !== undefined ? { requestId } : {}), home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, agentId: agent.id, ...(agent.appId ? { appId: agent.appId } : {}), name: agent.name, computerId: agent.computerId, dir: agent.dir, ...(requestId !== undefined ? { repeated: agent.repeated === true } : {}) }));
        else
            out(`${agent.name} ${agent.repeated ? 'was made already' : 'created'} (${agent.id}).\nIts key and certificate: ${agent.dir} (only on this computer)${agent.appId ? `\nIt belongs to the app ${agent.appId}.` : ''}`);
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err }, requestId !== undefined);
    }
}
const day = (time) => time.slice(0, 10);
const certificateLine = (c) => (c.notAfter ? `certificate from ${day(c.notBefore)} to ${day(c.notAfter)}` : 'certificate missing');
const identityLine = (o) => `${o.id}  ${o.name ?? '-'}  ${o.state === 'made' ? certificateLine(o) : 'not finished'}`;
export async function cmdAgentList(args, { home, transport, timeoutMs, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { listAgents } = await import('@asyx/agent');
    const agents = await listAgents({ home, transport, timeoutMs });
    if (o.json)
        out(JSON.stringify({ ok: true, agents: agents.map(({ id, ...a }) => ({ agentId: id, ...a })) }));
    else if (!agents.length)
        out('No agent on this computer. asyx agent create makes one.');
    else
        for (const a of agents)
            out(identityLine(a));
    return EXIT.OK;
}
const KINDS = {
    agent: { field: 'agentId', who: (id) => id, same: 'Its id, its name and its Onty are the same.', calls: { renew: 'renewAgent', rekey: 'rekeyAgent' } },
    app: { field: 'appId', who: (id) => `The app ${id}`, same: 'Its id is the same and its agents still belong to it.', calls: { renew: 'renewApp', rekey: 'rekeyApp' } },
};
const stillRefused = (err) => ({ seconds }) => err(`Asyx does not accept the certificate at this moment: trying for ${seconds} more seconds…`);
export async function cmdNewCertificate(word, what, usage, args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const at = args.findIndex((a) => !a.startsWith('--'));
    const id = args[at];
    const o = parse(args.filter((_, i) => i !== at));
    if (!o.error && !id)
        o.error = `${what} needs the id: asyx ${word} list shows it`;
    if (o.error) {
        err(`${o.error}\n${usage}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const kind = KINDS[word];
    const { [kind.calls[what]]: call } = await import('@asyx/agent');
    try {
        const c = await call(id, { home, transport, timeoutMs, waitForAgentsMs, onWait: what === 'renew' ? stillRefused(err) : waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, [kind.field]: c.id, dir: c.dir, notBefore: c.notBefore, notAfter: c.notAfter }));
        else
            out(`${kind.who(c.id)} has a new key, made on this computer, and a new ${certificateLine(c)}.\nThe certificate before it no longer works. ${kind.same}`);
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err });
    }
}
const WORDS = { yes: 'yes', no: 'no', unknown: 'not known' };
export async function cmdStatus(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error) {
        err(`${o.error}\n${STATUS_USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { computerStatus, listAgents, listApps, certificateDates } = await import('@asyx/agent');
    const s = await computerStatus({ home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
    const kept = s.setUp ? [
        ...(await listApps({ home, transport, timeoutMs })).map((o) => ({ ...o, ...certificateDates(o.id, { home }) })),
        ...await listAgents({ home, transport, timeoutMs }),
    ] : [];
    const asked = s.error && s.approved === 'unknown' ? EXIT.FAILED : EXIT.OK;
    if (o.json) {
        const certificates = kept.map(({ id, name, state, notBefore, notAfter }) => ({ id, name, state, notBefore, notAfter }));
        out(JSON.stringify({ ...s, ...(certificates.length ? { certificates } : {}) }));
        return asked;
    }
    if (!s.setUp) {
        out('This computer is not set up yet. Run asyx setup.');
        return EXIT.OK;
    }
    out(`Computer:              ${s.computerId}\nApproved:              ${WORDS[s.approved]}\nAgents on:             ${WORDS[s.agents]}\nOnty plan:             ${WORDS[s.ontyPlan]}`);
    for (const o of kept)
        out(identityLine(o));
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
    if (sub === 'list')
        return cmdAgentList(rest, opts);
    if (sub === 'renew' || sub === 'rekey')
        return cmdNewCertificate('agent', sub, USAGE, rest, opts);
    (opts?.err || console.error)(USAGE);
    return EXIT.USAGE;
}
