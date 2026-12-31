import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { withFolderLock, writeSafely } from '@asyx/agent/folder';
import { ensureKeyAndCsr } from '../lib/csr.js';
import { loadOrCreateClientId, getDeviceJsonPath } from '../lib/device.js';
import { endWith } from '../lib/end.js';
import { withKeyStorage } from '../lib/key-storage.js';
import { inHome } from '../lib/printed-lines.js';
const STS_URL = process.env.ASYX_STS_URL || 'https://www.asyx.ai/www/sts';
export default async function cmdSts(argv = process.argv.slice(2)) {
    const deviceJsonPath = getDeviceJsonPath();
    await access(deviceJsonPath, fsConstants.F_OK).catch(() => {
        console.error(`This command is for dev use only. Missing ${inHome('.asyx/device.json')}`);
        process.exit(2);
    });
    const args = new Set(argv);
    const tIndex = argv.indexOf('--ticket');
    const ticket = tIndex >= 0 ? argv[tIndex + 1] : null;
    if (!ticket) {
        console.error('Usage: asyx sts --ticket <ticket>');
        process.exit(2);
    }
    const clientId = loadOrCreateClientId();
    if (!/^cli_[A-F0-9]{12}$/.test(clientId)) {
        console.error('Invalid clientId format (expected cli_[A-F0-9]{12})');
        process.exit(2);
    }
    console.log(`🔐 Fetching certificate via STS for ${clientId} …`);
    const { csrPem, dir } = await ensureKeyAndCsr(clientId);
    const payload = withKeyStorage({ ticket, clientId, csrPem });
    const res = await fetch(STS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (res.status === 202) {
        console.error('⏳ Not ready yet (202). Try again shortly.');
        return endWith(2);
    }
    if (!res.ok) {
        const txt = await res.text();
        console.error(`STS failed: ${res.status} ${txt}`);
        return endWith(1);
    }
    const bundle = await res.json();
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const manifest = { clientId, endpoint: bundle.endpoint, region: bundle.region, issuedAt: Date.now() };
    withFolderLock(() => {
        writeSafely(path.join(dir, 'AmazonRootCA1.pem'), bundle.caPem, { mode: 0o644 });
        writeSafely(path.join(dir, 'device.pem.crt'), bundle.certPem);
        writeSafely(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    });
    console.log('✅ Certificate issued and stored.');
}
