'use strict';
const fs = require('node:fs');
const path = require('node:path');
function rmSync(target, options = {}) {
    if (process.platform !== 'win32') {
        fs.rmSync(target, options);
        return;
    }
    const { recursive = false, force = false, maxRetries = 0, retryDelay = 100 } = options;
    const again = (act) => {
        for (let i = 1;; i += 1) {
            try {
                return act();
            }
            catch (e) {
                if (e.code === 'ENOENT' && force)
                    return undefined;
                if (i > maxRetries || !['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM'].includes(e.code))
                    throw e;
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i * retryDelay);
            }
        }
    };
    const take = (at) => {
        const kind = again(() => fs.lstatSync(at));
        if (!kind)
            return;
        if (!recursive || !kind.isDirectory()) {
            again(() => fs.unlinkSync(at));
            return;
        }
        for (const name of again(() => fs.readdirSync(at)) ?? [])
            take(path.join(at, name));
        again(() => fs.rmdirSync(at));
    };
    take(target);
}
module.exports = { rmSync };
