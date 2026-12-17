'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { asyxFolder } = require('./folder.js');
const COMPUTER_ID = /^cli_[A-F0-9]{12}$/;
const readJson = (file) => { try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}
catch {
    return null;
} };
const filled = (file) => { try {
    return fs.statSync(file).size > 0;
}
catch {
    return false;
} };
function readComputer(home) {
    const configDir = process.env.ASYX_CONFIG_DIR?.trim();
    const id = readJson(path.join(configDir || asyxFolder(home), 'device.json'))?.clientId;
    if (typeof id !== 'string' || !COMPUTER_ID.test(id))
        return { setUp: false, id: null };
    const dir = path.join(asyxFolder(home), 'certs', id);
    const certPath = path.join(dir, 'device.pem.crt');
    const keyPath = path.join(dir, 'private.pem.key');
    if (!filled(certPath) || !filled(keyPath))
        return { setUp: false, id };
    const { endpoint, region } = readJson(path.join(dir, 'manifest.json')) || {};
    const caPath = path.join(dir, 'AmazonRootCA1.pem');
    return { setUp: true, id, complete: Boolean(endpoint && region) && filled(caPath), home, caPath, certPath, keyPath, endpoint, region };
}
module.exports = { readComputer };
