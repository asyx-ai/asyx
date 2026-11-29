#!/usr/bin/env node
// npm start: wires the real CLI (the asyx package) and SDK (@asyx/tunnel) into src/start.js.
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sdk from '@asyx/tunnel';
import { start, StartError } from './src/start.js';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const cliPkg = require.resolve('asyx/package.json');
const bin = JSON.parse(fs.readFileSync(cliPkg, 'utf8')).bin;
const cliPath = join(dirname(cliPkg), typeof bin === 'string' ? bin : bin.asyx);

/** Run the asyx CLI with --json; its last JSON line is the answer. Its output is never shown (it may name files). */
const cli = (args, { cwd }) => new Promise((resolve) => {
  execFile(process.execPath, [cliPath, ...args], { cwd, env: process.env, maxBuffer: 1 << 20 }, (err, stdout) => {
    const line = String(stdout).trim().split('\n').reverse().find((l) => l.startsWith('{'));
    let json = null; try { json = line ? JSON.parse(line) : null; } catch {}
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, json });
  });
});

try {
  await start({ dir: here, home: os.homedir(), fs, cli, sdk, newId: randomUUID });
} catch (e) {
  console.error(e instanceof StartError ? e.message : `Could not start: ${e?.message || e}`);
  process.exit(1);
}
