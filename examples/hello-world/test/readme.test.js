// What the README promises.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const md = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const section = (h) => md.split(/^## /m).find((s) => s.startsWith(h)) || '';

test('setup is the named step before, then clone to public URL in three commands', () => {
  assert.ok(md.indexOf('npx asyx setup') < md.indexOf('## Run it'));
  const cmds = /```sh\n([\s\S]*?)```/.exec(section('Run it'))[1].trim().split('\n');
  assert.deepEqual(cmds.map((c) => c.split(' ')[0]), ['git', 'npm', 'npm']);
  assert.match(cmds[0], /^git clone https:\/\/github\.com\/asyx-ai\/asyx && cd asyx\/examples\/hello-world$/);
  assert.equal(cmds[1], 'npm install'); assert.equal(cmds[2], 'npm start');
});

test('says it takes one of the account addresses (ten on the standard plan) and how to remove app and address', () => {
  assert.match(section('What it creates'), /One address\.\*\* The `hello-<id>` hostname is one of your account's addresses \(ten on the standard\s+plan\)/);
  const rm = section('Remove it');
  assert.match(rm, /asyx\.ai\/console\/devices/);
  assert.match(rm, /\*\*Delete app and\s+address\*\*/);
  assert.match(rm, /npx asyx app forget hello-<id>/);
});

test('says the account owner receives the usual "app created" email', () => {
  assert.match(section('What it creates'), /"app created" email\.\*\* The account owner receives it/);
});
