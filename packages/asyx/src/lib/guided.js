import fs from 'node:fs';
import { spawn } from 'node:child_process';
const PROGRESS_MS = 250;
const parsed = (text) => { try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}
catch {
    return null;
} };
export function stepLines({ write, now = Date.now }) {
    const say = (o) => write(`${JSON.stringify(o)}\n`);
    let under = null;
    let last = -Infinity;
    return {
        began(step, more = {}) { under = step; last = now(); say({ line: 'step', step, state: 'began', ...more }); },
        done(step, more = {}) { under = null; say({ line: 'step', step, state: 'done', ...more }); },
        approval: ({ link, code, expiresInSeconds }) => say({ line: 'approval_required', link, code, expiresInSeconds }),
        progress(step, bytes, total) { const t = now(); if (t - last < PROGRESS_MS)
            return; last = t; say({ line: 'progress', step, bytes, total }); },
        answer(o) {
            if (!o.ok && under)
                say({ line: 'step', step: under, state: 'failed', code: o.error, message: o.message });
            under = null;
            say({ line: 'answer', ...o });
        },
    };
}
export function stopper(reason) {
    let stopped = false;
    const heard = new Set();
    let reject;
    const end = new Promise((_, no) => { reject = no; });
    end.catch(() => { });
    return {
        get stopped() { return stopped; },
        stop(signal) { if (stopped && typeof signal !== 'string')
            return; stopped = true; reject(reason()); for (const f of heard)
            f(); },
        during: (promise) => Promise.race([end, promise]),
        check() { if (stopped)
            throw reason(); },
        onStop(f) { heard.add(f); if (stopped)
            f(); return () => heard.delete(f); },
    };
}
const isPipe = (fd) => { try {
    const s = fs.fstatSync(fd);
    return s.isFIFO() || s.isSocket();
}
catch {
    return false;
} };
export function watchStarter(ended, { proc = process, everyMs = 1_000, settledMs = 1_000, pipe = isPipe, now = Date.now } = {}) {
    const undo = [];
    const on = (from, what, f) => { from.on(what, f); undo.push(() => from.off(what, f)); };
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
        on(proc, signal, ended);
    const parent = proc.ppid;
    const timer = setInterval(() => { if (proc.ppid !== parent)
        ended(); }, everyMs);
    undo.push(() => clearInterval(timer));
    on(proc.stdout, 'error', ended);
    on(proc.stderr, 'error', () => { });
    if (pipe(0)) {
        const from = now();
        const input = proc.stdin;
        const closed = () => { leave(); if (now() - from >= settledMs)
            ended(); };
        const leave = () => { input.off('end', closed); input.off('error', closed); input.off('data', leave); input.pause(); };
        input.on('end', closed);
        input.on('error', closed);
        input.on('data', leave);
        undo.push(leave);
    }
    return () => { for (const f of undo.splice(0))
        f(); };
}
const refusesSteps = (o) => o?.status === 'refused' && o.code === 'usage' && o.line === undefined && String(o.message ?? '').includes('Nothing was written');
export function startInstaller(file, args, cwd, { pass = () => { }, stop = null, attended = false, graceMs = 2_000 } = {}) {
    return new Promise((resolve) => {
        let child;
        const failed = (e) => resolve({ code: null, line: `could not start ${file}: ${e.message}`, refusedSteps: false });
        try {
            child = spawn(file, args, { cwd, stdio: [attended ? 'inherit' : 'ignore', 'pipe', 'inherit'], detached: !attended });
        }
        catch (e) {
            failed(e);
            return;
        }
        let rest = Buffer.alloc(0);
        let held = null;
        let last = '';
        let timer;
        let over = false;
        const line = (bytes) => {
            const text = bytes.toString('utf8').trim();
            if (held) {
                pass(held);
                held = null;
            }
            else if (!last && args.includes('--steps') && refusesSteps(parsed(text)))
                held = bytes;
            if (text)
                last = text;
            if (held !== bytes)
                pass(bytes);
        };
        child.stdout.on('data', (b) => {
            rest = Buffer.concat([rest, b]);
            for (let at = rest.indexOf(10); at >= 0; at = rest.indexOf(10)) {
                line(rest.subarray(0, at + 1));
                rest = rest.subarray(at + 1);
            }
        });
        const end = (code) => {
            if (over)
                return;
            over = true;
            clearTimeout(timer);
            off();
            child.stdout.destroy();
            if (rest.length)
                line(Buffer.concat([rest, Buffer.from('\n')]));
            const refusedSteps = held !== null && code === 10;
            if (held && !refusedSteps)
                pass(held);
            resolve({ code, line: parsed(last) ?? (last || null), refusedSteps });
        };
        const off = stop ? stop.onStop(() => { try {
            child.kill('SIGINT');
        }
        catch { } }) : () => { };
        child.on('error', (e) => { if (over)
            return; over = true; off(); failed(e); });
        child.on('exit', (code) => { timer = setTimeout(() => end(code), graceMs); });
        child.on('close', end);
    });
}
export const written = (stream = process.stdout) => new Promise((resolve) => { if (stream.destroyed || stream.writableEnded)
    resolve();
else
    stream.write('', () => resolve()); });
