import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
export class ArchiveRefused extends Error {
    constructor(message) { super(message); this.name = 'ArchiveRefused'; this.code = 'file_differs'; }
}
const BLOCK = 512;
const text = (b, from, length) => { const s = b.subarray(from, from + length); const end = s.indexOf(0); return s.subarray(0, end < 0 ? s.length : end).toString('utf8'); };
const octal = (b, from, length) => {
    if (b[from] & 0x80) {
        let n = 0;
        for (let i = from + 1; i < from + length; i++)
            n = n * 256 + b[i];
        return n;
    }
    const s = text(b, from, length).trim();
    return s ? parseInt(s, 8) : 0;
};
const pax = (buf) => {
    const out = {};
    let at = 0;
    const s = buf.toString('utf8');
    while (at < s.length) {
        const space = s.indexOf(' ', at);
        if (space < 0)
            break;
        const len = Number(s.slice(at, space));
        if (!len)
            break;
        const rec = s.slice(space + 1, at + len - 1);
        const eq = rec.indexOf('=');
        if (eq > 0)
            out[rec.slice(0, eq)] = rec.slice(eq + 1);
        at += len;
    }
    return out;
};
export function entryProblem({ name, type, link }) {
    const p = name.replace(/^(\.\/)+/, '');
    const inside = (q) => !path.posix.isAbsolute(q) && !q.split('/').includes('..') && q !== '';
    if (p === '' || p === '.' || p === './')
        return type === 'dir' ? null : `an entry with no name`;
    if (!inside(p))
        return `${name} is outside the release folder`;
    if (type === 'symlink') {
        if (path.posix.isAbsolute(link))
            return `${name} links to ${link}, outside the release folder`;
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(p), link));
        if (target === '..' || target.startsWith('../'))
            return `${name} links to ${link}, outside the release folder`;
        return null;
    }
    if (type === 'hardlink')
        return inside(link.replace(/^(\.\/)+/, '')) ? null : `${name} links to ${link}, outside the release folder`;
    if (type === 'file' || type === 'dir')
        return null;
    return `${name} is neither a file, a folder nor a link`;
}
const TYPES = { 0: 'file', '': 'file', 7: 'file', 5: 'dir', 2: 'symlink', 1: 'hardlink' };
export async function checkArchive(file) {
    const entries = [];
    let buf = Buffer.alloc(0);
    let skip = 0;
    let want = null;
    let longName = null;
    let longLink = null;
    let paxNext = {};
    let ended = false;
    const take = (header) => {
        const flag = String.fromCharCode(header[156] || 48).replace('\0', '0');
        const size = octal(header, 124, 12);
        let name = text(header, 0, 100);
        const prefix = header.subarray(257, 263).toString('latin1') === 'ustar\0' ? text(header, 345, 155) : '';
        if (prefix)
            name = `${prefix}/${name}`;
        let link = text(header, 157, 100);
        if (['x', 'g', 'L', 'K'].includes(flag))
            return { meta: flag, size };
        if (longName !== null) {
            name = longName;
            longName = null;
        }
        if (longLink !== null) {
            link = longLink;
            longLink = null;
        }
        if (paxNext.path)
            name = paxNext.path;
        if (paxNext.linkpath)
            link = paxNext.linkpath;
        paxNext = {};
        const type = TYPES[flag] ?? `type ${flag}`;
        const entry = { name, type, link };
        const why = entryProblem(entry);
        if (why)
            throw new ArchiveRefused(`The archive holds what may not be unpacked: ${why}.`);
        entries.push(entry);
        return { size: type === 'file' ? size : 0 };
    };
    const eat = () => {
        for (;;) {
            if (ended)
                return;
            if (skip > 0) {
                const n = Math.min(skip, buf.length);
                buf = buf.subarray(n);
                skip -= n;
                if (skip > 0)
                    return;
            }
            if (want) {
                if (buf.length < want.size)
                    return;
                const body = buf.subarray(0, want.size);
                buf = buf.subarray(want.size);
                skip = (BLOCK - (want.size % BLOCK)) % BLOCK;
                if (want.meta === 'x')
                    paxNext = pax(body);
                else if (want.meta === 'L')
                    longName = text(body, 0, body.length);
                else if (want.meta === 'K')
                    longLink = text(body, 0, body.length);
                want = null;
                continue;
            }
            if (buf.length < BLOCK)
                return;
            const header = buf.subarray(0, BLOCK);
            buf = buf.subarray(BLOCK);
            if (header.every((x) => x === 0)) {
                ended = true;
                return;
            }
            let sum = 0;
            for (let i = 0; i < BLOCK; i++)
                sum += i >= 148 && i < 156 ? 32 : header[i];
            if (sum !== octal(header, 148, 8))
                throw new ArchiveRefused('The archive is not a whole tar archive.');
            const t = take(header);
            if (t.meta)
                want = { meta: t.meta, size: t.size };
            else
                skip = Math.ceil(t.size / BLOCK) * BLOCK;
        }
    };
    await new Promise((resolve, reject) => {
        const gunzip = zlib.createGunzip();
        const fail = (e) => { gunzip.destroy(); reject(e instanceof ArchiveRefused ? e : new ArchiveRefused('The archive is not a whole .tar.gz archive.')); };
        gunzip.on('data', (chunk) => { if (ended)
            return; buf = buf.length ? Buffer.concat([buf, chunk]) : chunk; try {
            eat();
        }
        catch (e) {
            fail(e);
        } });
        gunzip.on('error', fail);
        gunzip.on('end', () => (ended || buf.length === 0 && entries.length ? resolve() : fail(new ArchiveRefused('The archive ends before its end.'))));
        fs.createReadStream(file).on('error', fail).pipe(gunzip);
    });
    throughLink(entries);
    return entries;
}
function throughLink(entries) {
    const clean = (q) => path.posix.normalize(q.replace(/^(\.\/)+/, '')).replace(/\/$/, '');
    const links = new Set(entries.filter((e) => e.type === 'symlink').map((e) => clean(e.name)));
    if (!links.size)
        return;
    const passes = (q) => { const parts = q.split('/').filter((x) => x !== '' && x !== '.'); for (let i = 1; i < parts.length; i++)
        if (links.has(clean(parts.slice(0, i).join('/'))))
            return true; return false; };
    for (const e of entries) {
        const target = e.type === 'symlink' ? `${path.posix.dirname(clean(e.name))}/${e.link}` : e.type === 'hardlink' ? e.link : null;
        if (passes(e.name) || (target !== null && (passes(target) || (e.type === 'hardlink' && links.has(clean(target)))))) {
            throw new ArchiveRefused(`The archive holds what may not be unpacked: ${e.name} goes through a link in the archive.`);
        }
    }
}
const TAR = ['/usr/bin/tar', '/bin/tar'].find((f) => fs.existsSync(f)) ?? '/usr/bin/tar';
export async function unpack(file, folder) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.chmodSync(folder, 0o700);
    await new Promise((resolve, reject) => {
        execFile(TAR, ['-xzf', file, '-C', folder], { timeout: 10 * 60_000 }, (e) => (e ? reject(new Error(`The archive could not be unpacked into ${folder}. Is the disk full?`)) : resolve()));
    });
}
