#!/usr/bin/env node
import { readFileSync } from 'node:fs';
if (process.argv[2] === '--version' || process.argv[2] === '-v') {
    console.log(`asyx ${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}`);
}
else {
    import('../src/main.js');
}
