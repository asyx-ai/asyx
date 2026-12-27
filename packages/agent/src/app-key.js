'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { writeSafely } = require('./folder.js');
const { keysInFilesOnly, placeByFiles } = require('./keys.js');
const { problem } = require('./errors.js');
const FORM_OF = Object.freeze({ file: 1, enclave: 2 });
const READS = 2;
const PLACES = Object.freeze({ file: 'file', chip: 'enclave' });
const fileIn = (dir) => path.join(dir, 'app.json');
const saidIn = (dir) => { try {
    const kept = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8'));
    return kept && typeof kept === 'object' ? kept : {};
}
catch {
    return {};
} };
const formIn = (dir) => { const { keyForm } = saidIn(dir); return typeof keyForm === 'number' ? keyForm : null; };
function checkForm(id, dir) { if (formIn(dir) > READS)
    throw problem('module_too_old', { appId: id }); }
function placeOf(dir) {
    const form = formIn(dir);
    return Object.keys(FORM_OF).find((place) => FORM_OF[place] === form) ?? placeByFiles(dir) ?? 'file';
}
function placeNamed(key, call) {
    if (key === undefined)
        return undefined;
    if (typeof key !== 'string' || !Object.hasOwn(PLACES, key))
        throw new TypeError(`${call}: key is 'file' or 'chip'`);
    if (key === 'chip' && keysInFilesOnly())
        throw problem('chip_not_available');
    return PLACES[key];
}
function writeForm(dir, form) {
    const kept = saidIn(dir);
    if (!kept.status || (kept.keyForm ?? null) === form)
        return;
    if (form === null)
        delete kept.keyForm;
    else
        kept.keyForm = form;
    writeSafely(fileIn(dir), `${JSON.stringify(kept, null, 2)}\n`);
}
const formAfter = (dir, place, named) => (named !== undefined || formIn(dir) !== null ? FORM_OF[place] : null);
module.exports = { FORM_OF, formIn, checkForm, placeOf, placeNamed, writeForm, formAfter };
