'use strict';
const fs = require('node:fs');
const { X509Certificate, createPrivateKey } = require('node:crypto');
const secondReading = { wait: () => new Promise((r) => { setTimeout(r, 100); }) };
function fits({ key, cert }) {
    try {
        return new X509Certificate(cert).checkPrivateKey(createPrivateKey(key));
    }
    catch {
        return false;
    }
}
async function readPair({ keyPath, certPath }) {
    const read = () => ({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) });
    const pair = read();
    if (fits(pair))
        return pair;
    await secondReading.wait();
    return read();
}
module.exports = { fits, readPair, secondReading };
