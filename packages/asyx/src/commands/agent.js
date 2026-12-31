import { EXIT } from '../lib/naming.js';
import { atTerminal, codeInWords, openPage } from '../lib/approval-page.js';
import { keepPrivate } from '../lib/private-modes.js';
import { keyStorageOf } from '../lib/keys.js';
import { here } from '../lib/key-storage.js';
const USAGE = 'Usage: asyx agent create [--slug <slug>] [--app <id>] [--request-id <id>] [--json]\n       asyx agent list [--json]\n       asyx agent rename <id|slug|name> (<slug> | --clear) [--json]\n       asyx agent renew <id|slug|name> [--json]\n       asyx agent rekey <id|slug|name> [--json]';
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
export function failed(e, json, { out, err, terminal = atTerminal, openImpl }, partB = false) {
    const { appId, ontys, computerId, computerName, limit, plan, planKind } = e;
    const error = partB ? partBCode(e) : e.code || 'failed';
    const reason = e.reason && e.reason !== error ? { reason: e.reason } : {};
    const approval = partB && e.link ? { link: e.link, code: e.approvalCode } : {};
    const seen = !json && Boolean(e.link) && terminal();
    if (json)
        out(JSON.stringify({ ok: false, error, ...reason, message: e.message, ...approval, ...(partB ? { limit, plan } : {}), ...(planKind ? { kind: planKind } : {}), appId, ontys, computerId, computerName }));
    else
        err([e.message, ...(e.link ? [`  ${e.link}`, ...(e.approvalCode ? [seen ? codeInWords(e.approvalCode) : `  code ${e.approvalCode}`] : [])] : []), ...(e.code === 'app_needed' && Array.isArray(ontys) ? ontys.map((s) => `  ${s.appId}  ${s.name}`) : [])].join('\n'));
    return seen ? openPage(e.link, openImpl).then(() => EXIT.FAILED) : EXIT.FAILED;
}
const called = (a) => (a.slug ? `${a.slug}  ${a.name ?? '-'}` : a.name ?? '-');
const calledInWords = (a) => (a.slug ? `${a.slug} (${a.name})` : a.name);
const MAY_BE_OLD = 'Asyx did not give the names and slugs of the agents now: those shown are kept on this computer, and they may be old.';
async function agentNamed(word, { home, transport, timeoutMs, err }) {
    const { findAgent } = await import('@asyx/agent');
    const { id, stale } = await findAgent(word, { home, transport, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    if (stale)
        err(`Asyx could not be asked: ${word} was looked up in the values kept on this computer, which may be old. It is ${id}.`);
    return id;
}
async function belongsToNone(computerId, home) {
    let apps;
    try {
        apps = (await import('./app.js')).appsForAgents(home, computerId);
    }
    catch {
        apps = null;
    }
    const how = apps?.length === 1 ? `An agent for Onty is made with --app:\n  asyx agent create --app ${apps[0].appId}`
        : `An agent for Onty is made with --app <id>${apps?.length === 0 ? '.' : ': asyx app list shows the ids.'}`;
    return `It belongs to no app. ${how}`;
}
function independentInWords({ appId, place }) {
    if (appId)
        return '';
    if (!place)
        return ' It is an independent agent and belongs to the plan Agents & Apps.';
    return ` It is an independent agent and belongs to the plan ${place.plan}: number ${place.number}${place.of === 'unlimited' ? '' : ` of ${place.of}`}.`;
}
export async function cmdAgentCreate(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error, terminal, openImpl } = {}) {
    const o = parse(args, ['slug', 'app', 'request-id']);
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
        const agent = await createAgent({ slug: o.slug, app: o.app, ...(requestId !== undefined ? { requestId } : {}), home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, agentId: agent.id, ...(agent.appId ? { appId: agent.appId } : {}), name: agent.name, slug: agent.slug, computerId: agent.computerId, dir: agent.dir, key_storage: keyStorageOf(agent.dir), ...(requestId !== undefined ? { repeated: agent.repeated === true } : {}) }));
        else
            out(`${calledInWords(agent)} ${agent.repeated ? 'was made already' : 'created'} (${agent.id}).${independentInWords(agent)}\nIts key and certificate: ${agent.dir} (only on this computer)\n${agent.appId ? `It belongs to the app ${agent.appId}.` : await belongsToNone(agent.computerId, home)}`);
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err, terminal, openImpl }, requestId !== undefined);
    }
}
const day = (time) => time.slice(0, 10);
const certificateLine = (c) => (c.notAfter ? `certificate from ${day(c.notBefore)} to ${day(c.notAfter)}` : 'certificate missing');
const identityLine = (o) => `${o.id.startsWith('agent_') ? `${called(o)}  ${o.id}` : `${o.id}  ${o.name ?? '-'}`}  ${o.state === 'made' ? certificateLine(o) : 'not finished'}${o.removed ? '  removed' : ''}`;
export async function cmdAgentList(args, { home, transport, timeoutMs, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { currentAgents } = await import('@asyx/agent');
    const { agents, stale } = await currentAgents({ home, transport, timeoutMs });
    if (stale)
        err(MAY_BE_OLD);
    if (o.json)
        out(JSON.stringify({ ok: true, ...(stale ? { stale: true } : {}), agents: agents.map(({ id, ...a }) => ({ agentId: id, ...a, key_storage: keyStorageOf(a.dir) })) }));
    else if (!agents.length)
        out('No agent on this computer. asyx agent create makes one.');
    else
        for (const a of agents)
            out(identityLine(a));
    return EXIT.OK;
}
const KINDS = {
    agent: { field: 'agentId', who: (id) => id, same: 'Its id, its name and its Onty are the same.', alone: 'Its id and its name are the same.', calls: { renew: 'renewAgent', rekey: 'rekeyAgent' } },
    app: { field: 'appId', who: (id) => `The app ${id}`, same: 'Its id is the same and its agents still belong to it.', alone: 'Its id is the same.', calls: { renew: 'renewApp', rekey: 'rekeyApp' } },
};
const stillRefused = (err) => ({ seconds }) => err(`Asyx does not accept the certificate at this moment: trying for ${seconds} more seconds…`);
export const wrongKeyWord = ({ key }) => (key === undefined || key === 'file' || key === 'chip' ? undefined : '--key is file or chip');
export async function cmdNewCertificate(word, what, usage, args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error, terminal, openImpl } = {}) {
    const valued = word === 'app' ? ['key'] : [];
    const at = args.findIndex((a, i) => !a.startsWith('--') && !(i > 0 && valued.some((v) => args[i - 1] === `--${v}`)));
    const named = args[at];
    const o = parse(args.filter((_, i) => i !== at), valued);
    if (!o.error)
        o.error = wrongKeyWord(o);
    if (!o.error && !named)
        o.error = `${what} needs the id: asyx ${word} list shows it`;
    if (o.error) {
        err(`${o.error}\n${usage}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const kind = KINDS[word];
    const { [kind.calls[what]]: call } = await import('@asyx/agent');
    try {
        const id = word === 'agent' ? await agentNamed(named, { home, transport, timeoutMs, err }) : named;
        const c = await call(id, { ...(o.key === undefined ? {} : { key: o.key }), home, transport, timeoutMs, waitForAgentsMs, onWait: what === 'renew' ? stillRefused(err) : waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, [kind.field]: c.id, dir: c.dir, key_storage: keyStorageOf(c.dir), notBefore: c.notBefore, notAfter: c.notAfter }));
        else {
            const { isOwnApp, isIndependent } = await import('./app.js');
            const same = (word === 'app' ? isOwnApp(home, c.id) : isIndependent(c.dir)) ? kind.alone : kind.same;
            out(`${kind.who(c.id)} has a new key, made on this computer, and a new ${certificateLine(c)}.\nThe certificate before it no longer works. ${same}${o.key === undefined ? '' : `\nIts key is ${keyStorageOf(c.dir) === 'enclave' ? here("in this Mac's Secure Enclave") : 'in a file'}, and stays there at each renewal.`}`);
        }
        return EXIT.OK;
    }
    catch (e) {
        return failed(word === 'app' ? await appKeyRefusal(e, home, named) : e, o.json, { out, err, terminal, openImpl });
    }
}
export async function cmdAgentRename(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error, terminal, openImpl } = {}) {
    const words = args.filter((a) => !a.startsWith('--'));
    const clear = args.includes('--clear');
    const o = parse(args.filter((a) => a.startsWith('--') && a !== '--clear'));
    if (!o.error && (words.length !== (clear ? 1 : 2) || words.includes('')))
        o.error = 'rename needs the agent, and its new slug or --clear';
    if (o.error) {
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { renameAgent } = await import('@asyx/agent');
    try {
        const id = await agentNamed(words[0], { home, transport, timeoutMs, err });
        const agent = await renameAgent(id, { slug: clear ? null : words[1], home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
        if (o.json)
            out(JSON.stringify({ ok: true, agentId: agent.id, name: agent.name, slug: agent.slug }));
        else
            out(agent.slug ? `${agent.name} has the slug ${agent.slug} now (${agent.id}).` : `${agent.name} has no slug now (${agent.id}).`);
        return EXIT.OK;
    }
    catch (e) {
        return failed(e, o.json, { out, err, terminal, openImpl });
    }
}
async function appKeyRefusal(e, home, id) {
    if (e?.code !== 'key_run_setup' || e.appKeyHere !== true)
        return e;
    const { isOwnApp, thisApp } = await import('./app.js');
    return Object.assign(new Error(here(`${thisApp(isOwnApp(home, id))}'s key does not work on this Mac. Run asyx setup: it gives the app a new key under the same id.`)), { code: 'app_not_here', reason: 'key_run_setup' });
}
const WORDS = { yes: 'yes', no: 'no', unknown: 'not known' };
export const KEY_WORDS = { enclave: here("key in this Mac's Secure Enclave"), file: 'key in a file' };
export async function cmdStatus(args, { home, transport, timeoutMs, waitForAgentsMs, out = console.log, err = console.error } = {}) {
    const o = parse(args);
    if (o.error) {
        err(`${o.error}\n${STATUS_USAGE}`);
        return EXIT.USAGE;
    }
    keepPrivate(home);
    const { computerStatus, currentAgents, listAgents, listApps, certificateDates } = await import('@asyx/agent');
    const s = await computerStatus({ home, transport, timeoutMs, waitForAgentsMs, onWait: waiting(err) });
    const { agents, stale } = !s.setUp ? { agents: [] } : s.agents === 'yes' ? await currentAgents({ home, transport, timeoutMs }) : { agents: await listAgents({ home, transport, timeoutMs }), stale: true };
    const kept = s.setUp ? [
        ...(await listApps({ home, transport, timeoutMs })).map((o) => ({ ...o, ...certificateDates(o.id, { home }) })),
        ...agents,
    ] : [];
    const asked = s.error && s.approved === 'unknown' ? EXIT.FAILED : EXIT.OK;
    if (o.json) {
        const certificates = kept.map(({ id, name, slug, state, notBefore, notAfter, dir }) => ({ id, name, ...(slug === undefined ? {} : { slug }), state, notBefore, notAfter, key_storage: keyStorageOf(dir) }));
        out(JSON.stringify({ ...s, ...(certificates.length ? { certificates } : {}) }));
        return asked;
    }
    if (!s.setUp) {
        out('This computer is not set up yet. Run asyx setup.');
        return EXIT.OK;
    }
    out(`Computer:              ${s.computerId}\nApproved:              ${WORDS[s.approved]}\nAgents on:             ${WORDS[s.agents]}\nOnty plan:             ${WORDS[s.ontyPlan]}`);
    out(s.key_storage === 'enclave' ? `${here("Keys: in this Mac's Secure Enclave")}${process.platform === 'win32' ? ' (TPM)' : ''}` : 'Keys: in files');
    for (const o of kept)
        out(`${identityLine(o)}  ${KEY_WORDS[keyStorageOf(o.dir)]}`);
    if (stale && agents.some((a) => a.state === 'made'))
        err(MAY_BE_OLD);
    if (s.error)
        err(s.error.message);
    else if (s.approved === 'yes' && s.ontyPlan === 'no')
        out(s.ontyPlanMessage || 'Agents are not enabled for your account.');
    else if (s.approved === 'yes' && s.agents === 'no' && s.ontyPlan === 'yes')
        out('Turn Agents on for this computer on the Computers page of the Asyx console.');
    else if (s.approved === 'yes' && s.agents === 'no')
        out('Turn Agents on for this computer in the Asyx console.');
    if (s.ontyHint)
        out(s.ontyHint);
    return asked;
}
export default async function cmdAgent(argv, opts) {
    const [sub, ...rest] = argv;
    if (sub === 'create')
        return cmdAgentCreate(rest, opts);
    if (sub === 'list')
        return cmdAgentList(rest, opts);
    if (sub === 'rename')
        return cmdAgentRename(rest, opts);
    if (sub === 'renew' || sub === 'rekey')
        return cmdNewCertificate('agent', sub, USAGE, rest, opts);
    (opts?.err || console.error)(USAGE);
    return EXIT.USAGE;
}
