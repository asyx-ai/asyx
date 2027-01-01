import { atTerminal, codeInWords, openPage } from '../lib/approval-page.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { randomUUID } from 'node:crypto';
import { EXIT } from '../lib/naming.js';
import { askAsComputer, askOnIdentityTopic, RequestFailed } from '../lib/agents-request.js';
import { ensureLauncher } from '../lib/launcher.js';
import { rmSync } from '../lib/remove.js';
import { SignatureRefused, VERSION_RE, checkChannel, checkSigned, sha256 } from '../lib/release-signature.js';
import { SIGNING_KEYS } from '../lib/onty-signing-keys.js';
import { ArchiveRefused, checkArchive, unpack } from '../lib/onty-archive.js';
import { installOf, newer, settingsOf } from '../lib/upgrade.js';
import { startInstaller, stepLines, stopper, watchStarter, written } from '../lib/guided.js';
import { parse } from './agent.js';
const USAGE = 'Usage: asyx get onty [--version <v>] [--json [--wait]]\n       asyx get onty --for-upgrade [--version <v>] [--json]\n       asyx get onty --out <folder> [--version <v>] [--json]';
export const SYSTEM = 'darwin-arm64';
export const archiveName = (version) => `onty-${version}-${SYSTEM}.tar.gz`;
const CONSOLE_APPS = 'the Asyx console, on the Computers page, under this computer\'s apps';
class Stop extends Error {
    constructor(code, message, more = {}) { super(message); this.code = code; this.more = more; }
}
const stop = (code, message, more) => { throw new Stop(code, message, more); };
function read(argv) {
    const [what, ...rest] = argv;
    if (what !== 'onty')
        return { error: what ? `asyx get knows only onty, not ${what}` : 'say what to get: onty' };
    const forUpgrade = rest.includes('--for-upgrade');
    const wait = rest.includes('--wait');
    const o = parse(rest.filter((a) => a !== '--for-upgrade' && a !== '--wait'), ['version', 'out']);
    if (o.error)
        return o;
    if (wait && (!o.json || forUpgrade || o.out !== undefined))
        return { error: '--wait goes with --json, and not with --for-upgrade or --out' };
    if (o.version !== undefined && !VERSION_RE.test(o.version))
        return { error: '--version needs a version such as 1.2.3' };
    if (forUpgrade && o.out !== undefined)
        return { error: '--for-upgrade and --out do not go together' };
    return { ...o, forUpgrade, wait };
}
export function placesOf(home) {
    const onty = path.join(home, '.onty');
    const keep = path.join(home, '.asyx', 'onty');
    return {
        onty, keep, record: path.join(keep, 'install.json'), numbers: path.join(keep, 'channels.json'),
        releases: path.join(onty, 'releases'), data: path.join(onty, 'data'), uninstalled: path.join(onty, 'uninstalled.json'),
        archive: (v) => path.join(keep, v, archiveName(v)), moveRelease: (v) => path.join(keep, v, 'release'), release: (v) => path.join(onty, 'releases', v),
    };
}
const exists = (p) => { try {
    fs.lstatSync(p);
    return true;
}
catch {
    return false;
} };
const readJson = (p) => { try {
    const o = JSON.parse(fs.readFileSync(p, 'utf8'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}
catch {
    return null;
} };
const userOnly = (dir) => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); };
export function placeOf(P, { recordGone = false } = {}) {
    if (recordGone)
        return 'first';
    const record = exists(P.record);
    if (!record && exists(P.uninstalled))
        return 'first';
    if (!record && exists(P.data))
        stop('onty_installed', 'Onty is installed on this computer already. To get a newer version, run onty upgrade.');
    let names = [];
    try {
        names = fs.readdirSync(P.onty).filter((n) => n !== '.DS_Store');
    }
    catch { }
    if (names.some((n) => n !== 'releases') && !exists(P.data) && !record)
        return 'move';
    return 'first';
}
export function installAnswer(code, line, { mode, back = false } = {}) {
    const j = line && typeof line === 'object' ? line : {};
    const said = typeof j.message === 'string' ? j.message : null;
    const log = typeof j.log === 'string' ? j.log : null;
    const more = { installCode: j.code ?? null, installStatus: j.status ?? null, log };
    if (code === 0)
        return { ok: true, status: j.status || (back ? 'taken_back' : 'installed'), message: said || (back ? 'The unfinished install was taken back.' : 'Onty is installed.'), more: { ...more, ...(j.identity ? { identity: j.identity } : {}), ...(back ? { identityMade: j.identity_made === true } : {}) } };
    const logWords = log ? ` The log is at ${log}.` : '';
    if (code === 10)
        return { ok: false, error: 'install_refused', message: `Onty's installer refused before it wrote anything: ${said || j.code || 'no reason given'}.${logWords}`, more };
    if (code === 20)
        return { ok: false, error: 'install_failed', message: `Onty's installer failed and took back what it had written: ${said || j.code || 'no reason given'}.${(j.mode || mode) === 'move' ? ' The old Onty runs again.' : ''}${logWords}`, more };
    if (code === 21 && j.code === 'record_not_ended')
        return { ok: false, error: 'install_not_taken_back', message: `Onty's move finished, and only its record is left: ${(said || j.code).replace(/[.\s]+$/, '')}. Run asyx get onty again: it ends the record and keeps the new Onty.${logWords}`, more };
    if (code === 21)
        return { ok: false, error: 'install_not_taken_back', message: `Onty's installer failed and did not take everything back: ${said || j.code || 'no reason given'}. Run asyx get onty again, which takes it back.${logWords}`, more };
    return { ok: false, error: 'install_fault', message: `Onty's installer stopped with a fault (exit ${code}): ${line && typeof line === 'object' ? JSON.stringify(line) : String(line || 'no answer')}.${logWords}`, more: { ...more, exitCode: code, line: line ?? null } };
}
function startWithTerminal(file, args, cwd) {
    return new Promise((resolve) => {
        let out = '';
        let child;
        try {
            child = spawn(file, args, { cwd, stdio: ['inherit', 'pipe', 'inherit'] });
        }
        catch (e) {
            resolve({ code: null, line: `could not start ${file}: ${e.message}` });
            return;
        }
        child.stdout.on('data', (b) => { out += b.toString('utf8'); });
        child.on('error', (e) => resolve({ code: null, line: `could not start ${file}: ${e.message}` }));
        child.on('close', (code) => {
            const last = out.trim().split('\n').filter(Boolean).at(-1) || '';
            let line;
            try {
                line = JSON.parse(last);
            }
            catch {
                line = last || null;
            }
            resolve({ code, line });
        });
    });
}
const askOverTopics = (r) => (r.space === 'identity' ? askOnIdentityTopic(r) : askAsComputer(r));
const POLL_MS = 3_000;
const SETTLE_MS = 30_000;
const LINK_SECONDS = 3600;
const ticketOf = (link) => { try {
    return new URL(link).searchParams.get('ticket');
}
catch {
    return null;
} };
const minutes = (seconds) => { const m = Math.max(1, Math.round(seconds / 60)); return `${m} minute${m === 1 ? '' : 's'}`; };
async function askAsyx(ask, message, requestId, tries = 3) {
    for (let i = 1;; i += 1) {
        try {
            return await ask({ group: 'onty', op: 'get', message, requestId });
        }
        catch (e) {
            if (!(e instanceof RequestFailed) || !['unreachable', 'no_answer'].includes(e.code) || i >= tries)
                throw e;
        }
    }
}
async function approvalLink(ask, version, requestId) {
    let data;
    try {
        data = await ask({ space: 'identity', op: 'onty_approval', message: { licence: true, ...(version ? { version } : {}) }, requestId });
    }
    catch {
        return null;
    }
    if (!data || typeof data !== 'object')
        return null;
    const { op: _op, ok, error, message, ...more } = data;
    if (ok === false && error === 'not_confirmed' && typeof more.link === 'string' && typeof more.code === 'string') {
        return { link: more.link, code: more.code, expiresInSeconds: Number.isSafeInteger(more.expiresInSeconds) ? more.expiresInSeconds : LINK_SECONDS, message };
    }
    if (ok === false && typeof error === 'string')
        stop(error, message || 'Asyx refused the request.', more);
    return null;
}
async function waitForApproval(ask, { link, code, expiresInSeconds }, { say, now, sleep, newRequestId, onNoAnswer, openImpl, answered = false }) {
    const ticket = ticketOf(link);
    const until = now() + expiresInSeconds * 1000;
    say('Approve Onty on this computer in your browser:');
    say(`  ${link}`);
    say(codeInWords(code));
    say(`The code works for ${minutes(expiresInSeconds)}.`);
    await openPage(link, openImpl);
    if (!ticket)
        return onNoAnswer();
    say('⏳ Waiting for approval…');
    for (let first = true;; first = false) {
        let data = null;
        try {
            data = await ask({ space: 'identity', op: 'onty_approval', message: { ticket }, requestId: newRequestId() });
        }
        catch { }
        const state = data?.ok === true && typeof data.state === 'string' ? data.state : null;
        if (!state && first && !answered)
            return onNoAnswer();
        if (state === 'approved') {
            say('✅ Approved.');
            return 'approved';
        }
        if (state === 'denied')
            stop('approval_denied', 'The approval was denied on the page, so Onty was not installed. To ask again, run asyx get onty.');
        if (state === 'expired' || now() >= until)
            stop('approval_expired', 'The code ran out before it was approved, so Onty was not installed. Run asyx get onty for a new code.');
        await sleep(POLL_MS);
    }
}
async function planSentence() {
    try {
        const { computerStatus } = await import('@asyx/agent');
        const s = await computerStatus({ waitForAgentsMs: 0 });
        return s.ontyPlan === 'no' ? s.ontyPlanMessage : null;
    }
    catch {
        return null;
    }
}
function checkAnswer(data, { asked, channel, lastNumber, now, keys, testKeys }) {
    const version = data.version;
    if (typeof version !== 'string' || !VERSION_RE.test(version) || (asked && version !== asked))
        stop('internal_error', 'Asyx gave an answer for another version. Nothing was kept.');
    let number = null;
    if (!asked) {
        try {
            const s = checkChannel(String(data.channel ?? ''), { product: 'onty', channel, lastNumber, now, keys, testKeys });
            if (s.version !== version)
                stop('signature_invalid', `The channel file names ${s.version}, not ${version}. Nothing was kept.`);
            number = s.number;
        }
        catch (e) {
            if (e.code === 'channel_expired') {
                let endsAt = null;
                try {
                    endsAt = JSON.parse(JSON.parse(data.channel).signed).endsAt;
                }
                catch { }
                stop('channel_expired', `The ${channel} channel of Onty is past its end date, so nothing is taken by channel until Asyx renews it. asyx get onty --version <version> still takes a version by its number.`, { endsAt });
            }
            throw e;
        }
    }
    const s = checkSigned(String(data.releaseSignature ?? ''), { product: 'onty', kinds: ['release', 'replacement'], keys, testKeys });
    const bytes = Buffer.from(String(data.release ?? ''), 'utf8');
    if (s.version !== version || s.sha256 !== sha256(bytes))
        stop('signature_invalid', `The release file of Onty ${version} is not the one Asyx signed. Nothing was kept.`);
    let release;
    try {
        release = JSON.parse(bytes.toString('utf8'));
    }
    catch {
        release = null;
    }
    const archive = Array.isArray(release?.files) ? release.files.find((f) => f?.name === archiveName(version)) : null;
    if (!archive || !/^[0-9a-f]{64}$/.test(archive.sha256 || '') || !Number.isSafeInteger(archive.size))
        stop('version_not_found', `Onty ${version} has no archive for this computer (${SYSTEM}).`);
    return { version, archive, number };
}
async function readBody(res, most, told) {
    const parts = [];
    let bytes = 0;
    for await (const part of res.body) {
        parts.push(part);
        bytes += part.length;
        if (bytes > most)
            break;
        told(bytes);
    }
    return Buffer.concat(parts);
}
async function keepArchive(P, version, archive, url, fetchImpl, { told = null, during = (p) => p, checking = () => { } } = {}) {
    userOnly(P.keep);
    userOnly(path.dirname(P.archive(version)));
    const file = P.archive(version);
    const hashOf = (f) => { try {
        return sha256(fs.readFileSync(f));
    }
    catch {
        return null;
    } };
    if (hashOf(file) === archive.sha256) {
        checking(archive.size);
        return { file, downloaded: false };
    }
    if (!/^https:\/\//.test(url || ''))
        stop('internal_error', 'Asyx gave an answer without a link. Nothing was kept. Try again.');
    let bytes;
    try {
        const res = await during(fetchImpl(url));
        if (!res.ok)
            throw new Error(`HTTP ${res.status}`);
        bytes = told ? await during(readBody(res, archive.size, told)) : Buffer.from(await res.arrayBuffer());
    }
    catch (e) {
        stop('download_failed', `The download did not finish (${e.cause?.code || e.message}). Nothing was kept. Run the same command again.`);
    }
    checking(bytes.length);
    if (bytes.length !== archive.size || sha256(bytes) !== archive.sha256)
        stop('file_differs', `The archive of Onty ${version} is not the file Asyx signed. Nothing was kept.`);
    withFolderLock(() => writeSafely(file, bytes, { mode: 0o600 }), { dir: path.dirname(P.keep) });
    return { file, downloaded: true };
}
async function unpackAnew(file, folder) {
    await checkArchive(file);
    rmSync(folder, { recursive: true, force: true });
    await unpack(file, folder);
    return folder;
}
async function unpackWhole(file, folder) {
    const work = `${folder}.partial`;
    await unpackAnew(file, work);
    rmSync(folder, { recursive: true, force: true });
    await new Promise((resolve, reject) => execFile('/bin/mv', ['-n', work, folder], (e) => (e ? reject(new Error(`${work} could not be renamed to ${folder}.`)) : resolve())));
    return folder;
}
function installedVersion(P) {
    try {
        const v = path.basename(fs.readlinkSync(path.join(P.onty, 'current')));
        return VERSION_RE.test(v) ? v : null;
    }
    catch {
        return null;
    }
}
async function takeBack(P, { say, start, note = () => { }, lines = QUIET }) {
    if (!exists(P.record))
        return { goOn: true };
    const r = readJson(P.record);
    if (!r)
        stop('install_not_taken_back', `The step record ${P.record} of an install or a move of Onty cannot be read, so it cannot be taken back by itself. Nothing was downloaded. asyx never deletes it: Onty's install guide says what to do.`, { record: P.record });
    const installer = typeof r.installer === 'string' && path.isAbsolute(r.installer) ? r.installer : null;
    if (installer && exists(installer)) {
        say('An install or a move of Onty did not finish. Taking it back first…');
        lines.began('taken_back');
        const { code, line } = await start(installer, ['install', '--back', '--json'], path.dirname(path.dirname(installer)));
        const its = installAnswer(code, line, { mode: r.mode, back: true });
        const a = lines === QUIET ? its : saidOnce(its, code);
        if (a.more?.identityMade)
            note({ identityMade: true });
        if (a.ok && a.more.identityMade)
            say(`An Onty may have been made at Asyx while it was being installed. Look for it in ${CONSOLE_APPS}.`);
        if (!a.ok)
            stop(a.error, a.message, a.more);
        say(a.message);
        lines.done('taken_back');
        if (a.status === 'moved')
            return { goOn: false, moved: a };
        note({ takenBack: true });
        if (exists(P.record))
            stop('install_not_taken_back', 'The unfinished install of Onty is still there after it was taken back. Run asyx get onty again.');
        return { goOn: true, takenBack: a };
    }
    if (r.mode === 'first') {
        say('An unfinished install of Onty was set aside: its installer is gone. Onty is unpacked anew and its installer started; it ends the old record.');
        return { goOn: true, recordGone: true };
    }
    const oldFolder = typeof r.old_folder === 'string' ? r.old_folder : '(not named in the record)';
    const login = typeof r.login_entry_saved === 'string' ? r.login_entry_saved : '(not named in the record)';
    stop('install_not_taken_back', [
        `A move of Onty did not finish, and its installer (${installer || 'not named in the record'}) is gone, so it cannot be taken back by itself. Nothing was downloaded.`,
        `The old Onty is in ${oldFolder}, and its login entry was saved as ${login}. Two acts put them back:`,
        `  1. move what is in ~/.onty now aside, and move ${oldFolder} back to ~/.onty;`,
        `  2. put the saved login entry ${login} back in ~/Library/LaunchAgents/ and log out and in again.`,
        `The record ${P.record} stays: asyx never deletes it.`,
    ].join('\n'), { oldFolder: r.old_folder ?? null, loginEntrySaved: r.login_entry_saved ?? null, record: P.record });
}
const QUIET = { began() { }, done() { }, approval() { }, progress() { } };
const withoutLink = ({ link: _link, code: _code, expiresInSeconds: _seconds, ...rest }) => rest;
const STOPPED = () => new Stop('interrupted', 'asyx get onty was stopped before it was done. Run the same command again, and it goes on.');
const answered = (line, steps) => Boolean(line) && typeof line === 'object' && (!steps || line.line === 'answer') && !/refus|fail|not_/.test(String(line.status ?? ''));
function saidOnce(a, code) {
    const { line: _line, ...more } = a.more;
    if (more.identity && typeof more.identity === 'object')
        more.identity = withoutLink(more.identity);
    return { ...a, more, message: a.error === 'install_fault' ? `Onty's installer stopped with a fault (exit ${code}).${more.log ? ` The log is at ${more.log}.` : ''}` : a.message };
}
async function startWithSteps(start, file, args, folder, { stop: halt = null, ...options }) {
    const r = await start(file, [...args, '--steps'], folder, { stop: halt, ...options });
    if (!r.refusedSteps)
        return { ...r, steps: true };
    halt?.check();
    return { ...await start(file, args, folder, { stop: halt, ...options }), steps: false };
}
export default async function cmdGet(argv, { keys = SIGNING_KEYS, testKeys = false, fetchImpl = fetch, home = os.homedir(), now = () => Date.now(), cwd = process.cwd(), channel = undefined, start = startWithTerminal, newId = () => `onty-${randomUUID()}`, noPlan = planSentence, out = console.log, err = console.error, ask: askOn = askOverTopics, terminal = atTerminal, openImpl, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), launcher = ensureLauncher, noOpen = false, write = (bytes) => process.stdout.write(bytes), flush = written, watch = watchStarter, startSteps = startInstaller, } = {}) {
    const o = read(argv);
    if (o.error) {
        if (argv.includes('--json') && argv.includes('--wait')) {
            stepLines({ write }).answer({ ok: false, error: 'usage', message: o.error });
            await flush();
        }
        err(`${o.error}\n${USAGE}`);
        return EXIT.USAGE;
    }
    const P = placesOf(home);
    const say = (s) => err(s);
    const sayLauncher = (r) => { if (r?.words && !o.json)
        say(r.words); };
    const lines = o.wait ? stepLines({ write, now }) : QUIET;
    const halt = o.wait ? stopper(STOPPED) : { stopped: false, during: (p) => p, check() { } };
    const done = (answer, words) => { if (o.wait)
        lines.answer({ ok: true, error: null, ...answer, ...takenBack });
    else if (o.json)
        out(JSON.stringify({ ok: true, error: null, ...answer, ...takenBack }));
    else
        out(words); return EXIT.OK; };
    const requestId = newId();
    let takenBack = {};
    let gotVersion = null;
    let installerSaid = false;
    const unwatch = o.wait ? watch(halt.stop) : () => { };
    try {
        let place = null;
        if (o.forUpgrade) {
            if (exists(P.record))
                stop('install_in_progress', 'An install or a move of Onty is under way or did not finish. Run asyx get onty, which takes it back first.');
        }
        else if (o.out === undefined) {
            const t = await takeBack(P, { say, lines, start: o.wait ? (file, args, dir) => startSteps(file, args, dir, { pass: write }) : start, note: (n) => { takenBack = { ...takenBack, ...n }; } });
            if (!t.goOn)
                return done({ status: 'moved', message: t.moved.message, request: requestId, ...t.moved.more }, t.moved.message);
            halt.check();
            place = placeOf(P, { recordGone: t.recordGone });
        }
        const ch = channel ?? settingsOf(installOf().runtime).channel;
        const ask = o.wait ? (r) => halt.during(askOn(r)) : askOn;
        const rest = o.wait ? (ms) => halt.during(sleep(ms)) : sleep;
        const waits = o.wait || (!o.json && terminal());
        let ids = 0;
        const newRequestId = () => `${requestId}-${ids += 1}`;
        let data;
        let approvedAt = null;
        let asking = true;
        let approvals = 0;
        const answeredNow = () => { if (asking)
            lines.done('asked'); asking = false; };
        const approve = async (l, more) => {
            approvals += 1;
            answeredNow();
            lines.began('approved');
            lines.approval(l);
            await waitForApproval(ask, l, { say, now, sleep: rest, newRequestId, openImpl: o.wait || noOpen ? async () => { } : openImpl, ...more });
            lines.done('approved');
        };
        lines.began('asked');
        for (let round = 0;; round += 1) {
            try {
                data = await askAsyx(ask, { version: o.version, channel: o.version ? undefined : ch, system: SYSTEM }, requestId);
            }
            catch (e) {
                if (!(e instanceof RequestFailed))
                    throw e;
                if (e.code === 'agents_off' && approvedAt !== null) {
                    if (now() - approvedAt < SETTLE_MS) {
                        await rest(POLL_MS);
                        continue;
                    }
                    stop('agents_off', e.message);
                }
                if (e.code === 'agents_off') {
                    const l = await approvalLink(ask, o.version, newRequestId());
                    halt.check();
                    if (!l) {
                        const words = await noPlan();
                        if (words)
                            stop('plan_refused', words, { reason: 'no_plan' });
                        stop('agents_off', e.message);
                    }
                    if (!waits)
                        stop('not_confirmed', `${l.message || 'Agents are off for this computer.'}\nOpen ${l.link} and enter the code ${l.code} on the approval page (it works for ${minutes(l.expiresInSeconds)}), then run asyx get onty again.`, { link: l.link, code: l.code, expiresInSeconds: l.expiresInSeconds });
                    await approve(l, { onNoAnswer: () => stop('agents_off', e.message), answered: true });
                    approvedAt = now();
                    continue;
                }
                stop(e.code === 'not_approved' ? 'not_an_active_computer' : e.code, e.message);
            }
            if (!data?.ok) {
                const { op: _op, ok: _ok, error, message, ...more } = data || {};
                if (error === 'licence_not_accepted') {
                    const again = `${message || "Onty's licence is not yet accepted for your account."}${more.link && !o.wait ? `\nOpen ${more.link}${more.code ? ` and check the code ${more.code}` : ''}, accept the licence there, then run asyx get onty again.` : ''}`;
                    if (waits && more.link && more.code && (o.wait ? approvals : round) < 3) {
                        const expiresInSeconds = Number.isSafeInteger(more.expiresInSeconds) ? more.expiresInSeconds : LINK_SECONDS;
                        await approve({ link: more.link, code: more.code, expiresInSeconds }, { onNoAnswer: () => stop(error, again, more) });
                        continue;
                    }
                    stop(error, again, more);
                }
                stop(error || 'internal_error', message || 'Asyx refused the request.', more);
            }
            break;
        }
        answeredNow();
        const numbers = readJson(P.numbers) || {};
        const { version, archive, number } = checkAnswer(data, { asked: o.version, channel: ch, lastNumber: Number.isSafeInteger(numbers[ch]) ? numbers[ch] : 0, now: now(), keys, testKeys });
        gotVersion = version;
        if (o.forUpgrade)
            sayLauncher(launcher({ home }));
        const installed = o.forUpgrade ? installedVersion(P) : null;
        if (installed && newer(installed, version))
            stop('older_version', `Onty ${version} is older than ${installed}, the one installed. Going back is onty home rollback.`);
        const licence = { licence: data.licence, licenceAt: data.licenceAt, request: requestId };
        if (o.forUpgrade && exists(P.release(version))) {
            return done({ version, release: P.release(version), ...licence, repeated: true }, `Onty ${version} is unpacked already: ${P.release(version)}`);
        }
        if (!o.json)
            say(`Getting Onty ${version}…`);
        lines.began('downloading', { bytes: 0, total: archive.size });
        const kept = await keepArchive(P, version, archive, data.archive?.url, fetchImpl, {
            told: o.wait ? (bytes) => lines.progress('downloading', bytes, archive.size) : null, during: halt.during,
            checking: (bytes) => { lines.done('downloading', { bytes, total: archive.size }); lines.began('checked'); },
        });
        lines.done('checked');
        if (number !== null)
            withFolderLock(() => writeSafely(P.numbers, `${JSON.stringify({ ...numbers, [ch]: number }, null, 2)}\n`, { mode: 0o600 }), { dir: path.dirname(P.keep) });
        if (o.forUpgrade) {
            userOnly(P.onty);
            userOnly(P.releases);
            const release = await unpackWhole(kept.file, P.release(version));
            return done({ version, release, ...licence, repeated: false }, `Onty ${version} is unpacked: ${release}`);
        }
        if (o.out !== undefined) {
            const folder = path.join(path.resolve(cwd, o.out), `onty-${version}`);
            await unpackAnew(kept.file, folder);
            return done({ version, folder, archive: kept.file, ...licence }, `Onty ${version} is unpacked for reading in ${folder}. Nothing was started.`);
        }
        let folder;
        halt.check();
        lines.began('unpacked');
        if (place === 'move')
            folder = await unpackAnew(kept.file, P.moveRelease(version));
        else {
            userOnly(P.onty);
            userOnly(P.releases);
            folder = await unpackWhole(kept.file, P.release(version));
        }
        lines.done('unpacked');
        halt.check();
        sayLauncher(launcher({ home }));
        say(`Starting Onty's installer from ${folder}…`);
        lines.began('installing');
        const installer = [path.join(folder, 'bin', 'onty'), ['install', '--licence', data.licence, '--licence-at', data.licenceAt, '--request', requestId, '--json'], folder];
        const { code, line, steps } = o.wait ? await startWithSteps(startSteps, ...installer, { pass: write, stop: halt })
            : noOpen ? await startWithSteps(startSteps, ...installer, { attended: true }) : await start(...installer);
        let a = installAnswer(code, line, { mode: place });
        if (o.wait)
            a = saidOnce(a, code);
        installerSaid = [0, 10, 20, 21].includes(code);
        if (steps !== undefined && a.ok && !answered(line, steps))
            stop('install_fault', "Onty's installer ended without saying that Onty is installed. Run asyx get onty again.", { ...a.more, version, request: requestId });
        if (o.wait) {
            for (const [name, type] of [['opened', 'boolean'], ['address', 'string']])
                if (typeof line?.[name] === type)
                    a.more[name] = line[name];
        }
        else if (noOpen && a.ok && typeof line?.address === 'string')
            say(`Onty's page is at ${line.address}`);
        if (!a.ok)
            stop(a.error, a.message, { ...a.more, version, request: requestId });
        const id = a.more.identity;
        const idWords = id && id.made === false ? `\nOnty could not be made at Asyx yet${id.error ? ` (${id.error})` : ''}.${id.link ? ` Open ${id.link}${id.code ? ` and check the code ${id.code}` : ''}.` : ''} Onty asks again when it next starts or opens.` : '';
        lines.done('installing');
        return done({ version, status: a.status, message: a.message, request: requestId, ...a.more }, `${a.message}${idWords}`);
    }
    catch (e) {
        let code = e.code;
        let message = e.message;
        let more = e.more || {};
        if (e instanceof SignatureRefused)
            message = `${e.message} Nothing was kept.`;
        else if (e instanceof ArchiveRefused)
            message = `${e.message} Nothing was unpacked.`;
        else if (!(e instanceof Stop)) {
            code = 'internal_error';
            message = `Something went wrong: ${e.message}`;
            more = {};
        }
        if (halt.stopped && !installerSaid) {
            const s = STOPPED();
            code = s.code;
            message = s.message;
            more = {};
        }
        if (o.wait)
            lines.answer({ ok: false, error: code, message, ...withoutLink(more), ...takenBack });
        else if (o.json)
            out(JSON.stringify({ ok: false, error: code, message, ...more, ...takenBack }));
        if (gotVersion) {
            try {
                fs.rmdirSync(path.dirname(P.archive(gotVersion)));
            }
            catch { }
        }
        err(message);
        return EXIT.FAILED;
    }
    finally {
        if (o.wait)
            await flush();
        unwatch();
    }
}
