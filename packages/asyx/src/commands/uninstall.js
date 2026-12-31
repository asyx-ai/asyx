import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { EXIT } from '../lib/naming.js';
import { launcherAt } from '../lib/launcher.js';
import { inHome, npmWord, windowsRemoveLine } from '../lib/printed-lines.js';
import { rmSync } from '../lib/remove.js';
import { currentOf, installOf, npmFolderWritable } from '../lib/upgrade.js';
const usage = (folder) => `Usage: asyx uninstall [--yes] [--remove-keys] [--json]\n       --yes            remove asyx without that question\n       --remove-keys    also remove ${folder}: the keys of this Computer, its apps, Onty and its agents`;
const COMPUTERS_PAGE = 'https://www.asyx.ai/console/devices';
const PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_MARK = '# Written by https://www.asyx.ai/install/asyx.sh';
const read = (file) => { try {
    return fs.readFileSync(file, 'utf8');
}
catch {
    return null;
} };
const readObject = (file) => { try {
    return Object(JSON.parse(read(file)));
}
catch {
    return {};
} };
const kindOf = (file) => { try {
    return fs.lstatSync(file);
}
catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR')
        return null;
    throw e;
} };
const real = (file) => { try {
    return fs.realpathSync(file);
}
catch {
    return file;
} };
const namesIn = (dir) => { try {
    return fs.readdirSync(dir).sort();
}
catch {
    return [];
} };
const unquoted = (t) => (t.startsWith("$'")
    ? Buffer.from(t.slice(2, -1).replace(/\\(?:([0-7]{3})|(.))/g, (_, octal, c) => (octal ? String.fromCharCode(parseInt(octal, 8)) : c)), 'latin1').toString('utf8')
    : t.replace(/\\(.)/g, '$1'));
export function isStarter(file, runtime) {
    if (!kindOf(file)?.isFile())
        return false;
    const lines = (read(file) ?? '').split('\n');
    const folder = unquoted(lines.find((l) => l.startsWith('r='))?.slice(2) ?? '');
    return lines[1] === SCRIPT_MARK && Boolean(folder) && real(folder) === real(runtime) && lines.some((l) => l.startsWith('exec "$r/versions/$v/'));
}
export function keysIn(folder) {
    const computer = readObject(path.join(folder, 'device.json')).clientId;
    const certs = namesIn(path.join(folder, 'certs')).filter((d) => /^cli_/.test(d));
    const of = (dir, word, say) => namesIn(path.join(folder, dir)).filter((d) => new RegExp(`^${word}_[0-9A-F]{12}$`).test(d))
        .map((id) => { const { name, slug } = readObject(path.join(folder, dir, id, `${word}.json`)); return `${say(slug && name ? `${slug}, ${name}` : name)} (${id})`; });
    const which = computer ? 'an earlier' : 'a';
    const named = (what) => (name) => (name ? `${what} ${name}` : what);
    return [
        ...(computer ? [`this Computer's key and certificate (${computer})`] : []),
        ...certs.filter((id) => id !== computer).map((id) => `${which} Computer's key and certificate (${id})`),
        ...of('apps', 'app', named('the key of the app')),
        ...of('services', 'service', (name) => (name && name !== 'Onty' ? `Onty's key: ${name}` : "Onty's key")),
        ...of('agents', 'agent', named('the key of the agent')),
    ];
}
export const WINDOWS_LIST = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false',
    '$all = @(Get-CimInstance Win32_Process)',
    "$named = @($all | Where-Object { $_.CommandLine -like '*asyx*' } | ForEach-Object { $sid = $null; try { $sid = (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid } catch { }; @{ pid = $_.ProcessId; command = $_.CommandLine; sid = $sid } })",
    'ConvertTo-Json -Compress -Depth 3 -InputObject @{ me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; count = $all.Count; list = $named }',
].join('; ');
const askWindows = () => execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 60_000 });
export function windowsProcesses(text) {
    const { me, count, list } = JSON.parse(text);
    if (!me || !(count > 0) || !Array.isArray(list))
        throw new Error('Windows named no process');
    return list.filter((p) => p.pid && p.command && p.sid).map((p) => ({ pid: p.pid, mine: p.sid === me, command: p.command }));
}
export function processes({ platform = process.platform, ask = askWindows } = {}) {
    if (platform === 'win32')
        return windowsProcesses(ask());
    const out = execFileSync('ps', ['-axww', '-o', 'pid=,uid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
    const list = out.split('\n').flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l); return m ? [{ pid: Number(m[1]), mine: Number(m[2]) === process.getuid(), command: m[3] }] : []; });
    if (!list.length)
        throw new Error('ps named no process');
    return list;
}
const RUNNER = '^(?:/(?:(?! -|[\'"\\\\]).)*/)?(?:node|bash|sh)(?: +(?:-r|--require|--import|--loader|--experimental-loader) +\\S+| +-\\S+)* +';
const RUNS = new RegExp(`${RUNNER}$`);
const ANOTHER_ASYX = new RegExp(`${RUNNER}/\\S*/\\.?bin/asyx(?:\\.js)?(?: |$)`);
const windowsPath = (p) => path.win32.normalize(p).toLowerCase();
const windowsWords = (line) => (line.match(/(?:[^\s"]|"[^"]*(?:"|$))+/g) ?? []).map((t) => t.replace(/"/g, ''));
function windowsRuns(command) {
    const [program = '', ...words] = windowsWords(command);
    const name = path.win32.basename(program).toLowerCase().replace(/\.exe$/, '');
    if (name === 'cmd') {
        const line = /\s\/[ck]\s*(.*)$/i.exec(command)?.[1] ?? '';
        return [program, windowsWords(/^".*".*"$/.test(line) ? line.slice(1, -1) : line)[0]];
    }
    if (name !== 'node')
        return [program];
    let at = 0;
    while (words[at]?.startsWith('-'))
        at += /^(?:-r|--require|--import|--loader|--experimental-loader)$/.test(words[at]) ? 2 : 1;
    return [program, words[at]];
}
const ANOTHER_ASYX_WINDOWS = /^(?:[a-z]:|\\).*\\(?:bin\\asyx(?:\.js)?|asyx\.cmd)$/;
function ownOnWindows(list, { folders, files, not }) {
    const both = (paths) => [...new Set(paths.flatMap((p) => [p, real(p)]).map(windowsPath))];
    const inFolders = both(folders).map((f) => `${f}\\`);
    const same = both(files);
    return list.filter(({ pid, mine, command }) => !not.includes(pid) && windowsRuns(command).filter(Boolean).map(windowsPath)
        .some((p, n) => inFolders.some((f) => p.startsWith(f)) || same.includes(p) || (n === 1 && mine && ANOTHER_ASYX_WINDOWS.test(p))));
}
export function ownProcesses(list, { folders, files, not = [], platform = process.platform }) {
    if (platform === 'win32')
        return ownOnWindows(list, { folders, files, not });
    const runs = (command, file, whole) => {
        const at = command.indexOf(file);
        if (at === -1 || (whole && !/^(?: |$)/.test(command.slice(at + file.length))))
            return false;
        return at === 0 || RUNS.test(command.slice(0, at));
    };
    const both = (paths) => [...new Set(paths.flatMap((p) => [p, real(p)]))];
    const inFolders = both(folders).map((f) => `${f}${path.sep}`);
    const same = both(files);
    return list.filter(({ pid, mine, command }) => !not.includes(pid) && ((mine && ANOTHER_ASYX.test(command)) || inFolders.some((f) => runs(command, f, false)) || same.some((f) => runs(command, f, true))));
}
function pathFile(home, env) {
    const shell = path.basename(env.SHELL || '/bin/zsh');
    if (shell === 'zsh')
        return env.ZDOTDIR && real(env.ZDOTDIR) !== real(home) ? path.join(env.ZDOTDIR, '.zprofile') : '~/.zprofile';
    if (shell === 'bash')
        return kindOf(path.join(home, '.bash_profile')) || !kindOf(path.join(home, '.profile')) ? '~/.bash_profile' : '~/.profile';
    return shell === 'fish' ? '~/.config/fish/fish_variables' : '~/.profile';
}
function remove(target) {
    if (kindOf(target)?.isSymbolicLink())
        throw new Error(`it is a link to ${real(target)}`);
    rmSync(target, { recursive: true, force: true, maxRetries: 3 });
}
async function typed(question) {
    const io = createInterface({ input: process.stdin, output: process.stderr });
    try {
        return await Promise.race([io.question(question), new Promise((ok) => { io.once('close', () => ok(null)); })]);
    }
    finally {
        io.close();
    }
}
const isYes = (answer) => /^y(es)?$/i.test(answer?.trim() ?? '');
function removeProgram(runtime, starter, runs) {
    const versions = path.join(runtime, 'versions');
    for (const dir of [runtime, versions])
        if (kindOf(dir)?.isSymbolicLink())
            remove(dir);
    for (const v of namesIn(versions))
        if (v !== runs)
            remove(path.join(versions, v));
    for (const f of namesIn(runtime))
        if (!['versions', 'current'].includes(f))
            remove(path.join(runtime, f));
    remove(versions);
    remove(runtime);
    if (starter)
        remove(starter);
}
async function uninstall(argv, { home = os.homedir(), env = process.env, platform = process.platform, install = installOf({ home }), list = processes, person = process.stdin.isTTY && process.stdout.isTTY, type = typed, out = console.log, err = console.error } = {}) {
    const named = (rel) => inHome(rel, { home, platform });
    const unknown = argv.find((a) => !['--yes', '--remove-keys', '--json'].includes(a));
    if (unknown) {
        err(`asyx uninstall does not know ${unknown}.\n${usage(named('.asyx'))}`);
        return EXIT.USAGE;
    }
    const windows = platform === 'win32';
    const [yes, removeKeys, json] = ['--yes', '--remove-keys', '--json'].map((a) => argv.includes(a));
    const runtime = path.join(home, '.asyx-runtime');
    const starter = path.join(home, '.local', 'bin', windows ? 'asyx.cmd' : 'asyx');
    const folder = path.join(home, '.asyx');
    const how = install.how === 'script' && real(install.runtime) !== real(runtime) ? 'other' : install.how;
    const byScript = windows && install.how === 'script' && path.basename(install.runtime) === 'asyx-runtime';
    const short = (p) => (!windows && p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);
    const say = json ? () => { } : out;
    const result = { removed: [], kept: [], already_gone: [] };
    const npmLine = how === 'npm' ? `${!windows && !npmFolderWritable(install) ? 'sudo ' : ''}${npmWord(platform)} uninstall -g asyx` : undefined;
    const ends = (ok, code, message, more = {}) => {
        if (json)
            out(JSON.stringify({ ok, code, message, ...result, ...(npmLine ? { run: npmLine } : {}), console: COMPUTERS_PAGE, ...more }));
        else
            (ok ? out : err)(message);
        return ok ? EXIT.OK : EXIT.FAILED;
    };
    const onty = [path.join(home, '.onty'), path.join(home, '.local', 'bin', 'onty')].filter(kindOf);
    const hasStarter = kindOf(starter);
    const ours = Boolean(hasStarter) && isStarter(starter, runtime);
    const launcher = Boolean(hasStarter) && !ours && launcherAt(starter).kind === 'own';
    const program = how === 'script' ? [runtime, ...(ours ? [starter] : [])].filter(kindOf) : [];
    const hasKeys = Boolean(kindOf(folder));
    const keys = keysIn(folder);
    const { clientId } = readObject(path.join(folder, 'device.json'));
    const stays = [...(how === 'script' ? (hasStarter && !ours && !launcher ? [starter] : []) : [PACKAGE, ...(kindOf(runtime) ? [runtime] : [])]), ...onty];
    const nothing = () => { result.kept = [...program, ...(launcher ? [starter] : []), ...(hasKeys ? [folder] : []), ...stays]; };
    const refused = () => {
        let running;
        try {
            running = ownProcesses(list(), { folders: [runtime, ...(byScript ? [install.runtime] : []), ...(how === 'script' ? [] : [PACKAGE]), ...(how === 'npm' ? [path.join(install.modules, 'asyx')] : [])], files: [starter, ...(how === 'npm' ? [windows ? path.join(install.prefix, 'asyx.cmd') : path.join(install.prefix, 'bin', 'asyx')] : [])], not: [process.pid, process.ppid], platform });
        }
        catch {
            nothing();
            return ends(false, 'processes_unknown', `asyx could not see which programs run on this computer, so nothing was removed.${npmLine ? ` To remove the program: ${npmLine}` : ''}`);
        }
        if (!running.length)
            return null;
        nothing();
        const shown = running.map(({ pid, command }) => ({ pid, command: command.length > 120 ? `${command.slice(0, 119)}…` : command }));
        return ends(false, 'running', [`asyx is running on this computer, so nothing was removed. Stop it first, with Ctrl+C in its ${windows ? 'window' : 'Terminal window'} or with the line shown, then run asyx uninstall again:`, ...shown.map((p) => `  ${p.command}\n    ${windows ? `taskkill /PID ${p.pid} /T /F` : `kill ${p.pid}`}`)].join('\n'), { running: shown });
    };
    let stopped = refused();
    if (stopped !== null)
        return stopped;
    if (how === 'script') {
        const versions = namesIn(path.join(runtime, 'versions'));
        say(['asyx uninstall removes asyx from this computer:', `  ${short(runtime)}, with ${versions.length === 1 ? 'version' : 'versions'} ${versions.join(', ')} and the file that names the one that runs`,
            ...(ours ? [`  ${short(starter)}, which starts it`] : [])].join('\n'));
        if (!yes && !(person && !json && isYes(await type('Remove asyx? Type yes or no: ')))) {
            nothing();
            return ends(false, 'not_confirmed', `Nothing was removed.${person && !json ? '' : ` With no person to ask, asyx uninstall --yes removes asyx, and --remove-keys also removes ${named('.asyx')}.`}`);
        }
    }
    else if (how === 'npm')
        say(`asyx ${currentOf(install)} was installed with npm, so npm removes it. Run this line when asyx uninstall has ended:\n  ${npmLine}`);
    else if (byScript)
        say(`The install script put this asyx on this computer. To remove it, run this line when asyx uninstall has ended:\n  ${windowsRemoveLine([install.runtime, starter].filter(kindOf))}`);
    else
        say(`This asyx, in ${short(PACKAGE)}, was installed neither with the install script nor with npm install -g. Remove it the way it was installed.`);
    if (launcher)
        say(`${short(starter)}, the launcher asyx get onty wrote, goes too.`);
    let keysToo = false;
    if (hasKeys) {
        say([`${short(folder)} holds what Asyx knows this computer by. With it go:`, ...keys.map((k) => `  ${k}`), `  and everything else in ${short(folder)}`, 'Asyx has no copy of these keys.',
            ...(onty.length ? [`Onty's identity stops working once ${named('.asyx')} is removed.`] : [])].join('\n'));
        const answer = removeKeys ? 'yes' : person && !json ? await type(`Remove ${short(folder)} too? Type yes or no: `) : 'no';
        if (answer === null) {
            nothing();
            return ends(false, 'not_confirmed', 'Nothing was removed.');
        }
        keysToo = isYes(answer);
    }
    stopped = refused();
    if (stopped !== null)
        return stopped;
    const failed = [];
    const take = (target) => {
        try {
            remove(target);
            result.removed.push(target);
        }
        catch (e) {
            failed.push(`${short(target)} was not removed whole: ${e.message}`);
            result.kept.push(target);
        }
    };
    const wait = () => { };
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'])
        process.on(s, wait);
    try {
        if (keysToo)
            take(folder);
        else if (hasKeys)
            result.kept.push(folder);
        else
            result.already_gone.push(folder);
        if (launcher)
            take(starter);
        if (how === 'script') {
            if (!hasStarter)
                result.already_gone.push(starter);
            if (!kindOf(path.join(runtime, 'current')))
                result.already_gone.push(path.join(runtime, 'current'));
            if (failed.length)
                result.kept.push(...program);
            else {
                try {
                    removeProgram(runtime, ours && starter, currentOf(install));
                }
                catch (e) {
                    failed.push(`asyx was not removed whole: ${e.message}`);
                }
                for (const target of program)
                    (kindOf(target) ? result.kept : result.removed).push(target);
            }
        }
    }
    finally {
        for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'])
            process.off(s, wait);
    }
    result.kept.push(...stays);
    if (result.removed.length)
        say(`Removed: ${result.removed.map(short).join(', ')}`);
    if (result.already_gone.length)
        say(`Already gone: ${result.already_gone.map(short).join(', ')}`);
    if (hasKeys && !keysToo)
        say(`${short(folder)} stays, with its keys. To remove it later${windows ? `, run: ${windowsRemoveLine([folder])}` : ': rm -rf ~/.asyx'}`);
    if (how === 'script' && hasStarter && !ours && !launcher)
        say(`${short(starter)} stays: it does not start the asyx in ${named('.asyx-runtime')}.`);
    if (how !== 'script' && kindOf(runtime))
        say(namesIn(path.join(runtime, 'versions')).length ? `${named('.asyx-runtime')} stays: it holds an asyx from the install script. To remove that one: ${short(starter)} uninstall` : `${named('.asyx-runtime')} stays: it holds asyx's settings for upgrades.`);
    if (onty.length)
        say(`Onty stays on this computer. To remove it: onty uninstall${result.removed.includes(folder) ? `\nOnty's identity went with ${named('.asyx')}, so it no longer works.` : ''}`);
    if (how === 'script')
        say(`The line that puts ~/.local/bin on your path stays where you put it, probably in ${pathFile(home, env)}: onty is found by the same line.`);
    say(`${clientId ? `This Computer (${clientId})` : 'A Computer that was set up here'} stays approved on your Asyx account until you remove it on the Computers page of the console: ${COMPUTERS_PAGE}`);
    if (failed.length)
        return ends(false, 'not_whole', `${failed.join('\n')}\nWhen that is put right, run asyx uninstall again.${how === 'script' ? ` If asyx no longer starts, this line removes the rest of it: rm -rf ~/.asyx-runtime${ours ? ' ~/.local/bin/asyx' : ''}` : ''}`);
    if (how === 'script')
        return ends(true, 'removed', 'The asyx that the install script put on this computer is removed.');
    return ends(true, how, how === 'npm' ? `npm's asyx is still installed. To remove it${windows && !npmFolderWritable(install) ? ', in a window opened as administrator' : ''}: ${npmLine}` : 'The asyx program is still installed.');
}
export default async function cmdUninstall(argv, opts = {}) {
    try {
        return await uninstall(argv, opts);
    }
    catch (e) {
        if (argv.includes('--json'))
            (opts.out ?? console.log)(JSON.stringify({ ok: false, code: 'failed', message: e.message, removed: [], kept: [], already_gone: [], console: COMPUTERS_PAGE }));
        else
            (opts.err ?? console.error)(`asyx uninstall stopped: ${e.message}`);
        return EXIT.FAILED;
    }
}
