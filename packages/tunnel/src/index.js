import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { AMAZON_ROOTS } from './amazon-root-ca.js';
import { keyFromDir, readExportedBundle, coreCredentials } from './keys.js';
const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;
const CLIENT_VERSION = `asyx-sdk@${VERSION}`;
const ID_RE = /^(app|cli)_[0-9A-F]{12}$/;
const ENDPOINT_RE = /^[a-z0-9.-]+\.iot\.[a-z0-9-]+\.amazonaws\.com$/;
export class AsyxError extends Error {
    constructor(code, message, details) { super(message || code); this.name = new.target.name; this.code = code; if (details)
        this.details = details; }
}
export class SetupRequiredError extends AsyxError {
}
export class HostnameNotAssignedError extends AsyxError {
}
export class AddressInUseError extends AsyxError {
}
export class CapExceededError extends AsyxError {
}
export class RotateError extends AsyxError {
}
export class RevokedError extends AsyxError {
}
export class RefusedError extends AsyxError {
}
export class ClockError extends AsyxError {
}
export class CredentialsError extends AsyxError {
}
export class ConnectionError extends AsyxError {
}
const HOSTNAME_REASONS = new Set(['app_address_only', 'target_not_in_account', 'hostname_not_assigned', 'customer.fqdn_owned_by_other']);
const REVOKED_REASONS = new Set(['identity_inactive', 'revoked', 'identity_revoked', 'identity_refused']);
const SETUP_REASONS = new Set(['setup_required', 'domain_not_found', 'account_not_migrated', 'no_default_address']);
export function toSdkError(e) {
    if (e instanceof AsyxError)
        return e;
    const code = String(e?.code || e?.reason || 'error');
    const details = e?.details;
    const msg = e?.message && e.message !== code ? e.message : undefined;
    if (code === 'computer_clock_wrong')
        return new ClockError(code, msg, details);
    if (code === 'address_in_use')
        return new AddressInUseError(code, msg || 'The address already has a live HTTP tunnel; pass replace: true to take over.', details);
    if (HOSTNAME_REASONS.has(code))
        return new HostnameNotAssignedError(code, msg || 'That hostname is not the address this identity may serve.', details);
    if (REVOKED_REASONS.has(code))
        return new RevokedError(code, msg || 'This identity was revoked or deleted.', details);
    if (SETUP_REASONS.has(code) || e?.name === 'SetupRequiredError')
        return new SetupRequiredError(code, msg, details);
    if (/cap_exceeded|allowance/.test(code))
        return new CapExceededError(code, msg, details);
    if (e?.name === 'ConnectionError' || /connect|timeout|network/.test(code))
        return new ConnectionError(code, msg, details);
    return new RefusedError(code, msg, details);
}
export function normalizeCredentials(c) {
    if (!c || typeof c !== 'object')
        throw new CredentialsError('credentials_missing', 'Pass credentials: { identityId, privateKeyPem, certificatePem, endpoint }.');
    const identityId = c.identityId || c.appId;
    const privateKeyPem = c.privateKeyPem;
    const certificatePem = c.certificatePem;
    const endpoint = String(c.endpoint || '').replace(/^https?:\/\//, '');
    if (!ID_RE.test(String(identityId || '')))
        throw new CredentialsError('credentials_invalid', 'identityId must be an app_ (or cli_) id.');
    if (!/BEGIN [A-Z ]*PRIVATE KEY/.test(String(privateKeyPem || '')))
        throw new CredentialsError('credentials_invalid', 'privateKeyPem is missing or not a PEM private key.');
    if (!/BEGIN CERTIFICATE/.test(String(certificatePem || '')))
        throw new CredentialsError('credentials_invalid', 'certificatePem is missing or not a PEM certificate.');
    if (!ENDPOINT_RE.test(endpoint))
        throw new CredentialsError('credentials_invalid', 'endpoint must be the AWS IoT data endpoint (…iot.<region>.amazonaws.com).');
    return Object.freeze({ identityId, privateKeyPem, certificatePem, endpoint, caPem: c.caPem || AMAZON_ROOTS });
}
export function credentialsFromEnv(env = process.env) {
    const v = (env.ASYX_CREDENTIALS || '').trim();
    if (!v)
        throw new CredentialsError('credentials_missing', 'ASYX_CREDENTIALS is not set. Set it to the output of asyx app export <name> (or a path to that file).');
    const text = v.startsWith('{') ? v : readExportedBundle(v);
    let j;
    try {
        j = JSON.parse(text);
    }
    catch {
        throw new CredentialsError('credentials_invalid', 'ASYX_CREDENTIALS is not valid JSON.');
    }
    return normalizeCredentials({ identityId: j.appId || j.identityId, privateKeyPem: j.privateKeyPem, certificatePem: j.certificatePem, endpoint: j.endpoint, caPem: j.caPem });
}
export function credentialsFromDir(dir) {
    const read = (f) => { const p = join(dir, f); if (!existsSync(p))
        throw new CredentialsError('credentials_missing', `Missing ${p}.`); return readFileSync(p, 'utf8'); };
    const app = JSON.parse(read('app.json'));
    const manifest = JSON.parse(read('manifest.json'));
    return normalizeCredentials({ identityId: app.appId, privateKeyPem: keyFromDir(dir, (p) => { throw new CredentialsError('credentials_missing', `Missing ${p}.`); }), certificatePem: read('device.pem.crt'), endpoint: manifest.endpoint, caPem: existsSync(join(dir, 'AmazonRootCA1.pem')) ? read('AmazonRootCA1.pem') : undefined });
}
const quiet = { debug() { }, info() { }, warn() { }, error() { } };
const open = new Set();
let signalsHooked = false;
function hookSignals() {
    if (signalsHooked)
        return;
    signalsHooked = true;
    for (const sig of ['SIGINT', 'SIGTERM']) {
        const onSig = async () => {
            await Promise.allSettled([...open].map((t) => t.close()));
            if (process.listenerCount(sig) === 0)
                process.kill(process.pid, sig);
        };
        process.once(sig, onSig);
    }
}
export class Tunnel {
    constructor(handle, info, { hostname, onClose }) {
        this._handle = handle;
        this._onClose = onClose;
        this._closed = false;
        this._listeners = new WeakMap();
        this.hostname = hostname;
        this.url = `https://${hostname}`;
        this.leaseId = info?.assignment?.leaseId || handle.assignment?.leaseId || null;
    }
    on(event, fn) { this._handle.on(event, this._typed(fn)); return this; }
    off(event, fn) { this._handle.off(event, this._typed(fn)); return this; }
    _typed(fn) {
        if (!this._listeners.has(fn))
            this._listeners.set(fn, (e, ...rest) => fn(e?.error?.code === 'computer_clock_wrong' ? { ...e, error: toSdkError(e.error) } : e, ...rest));
        return this._listeners.get(fn);
    }
    async close() {
        if (this._closed)
            return;
        this._closed = true;
        try {
            await this._handle.goodbye?.(2000);
        }
        catch { }
        try {
            this._handle.tunnel?.close();
        }
        catch { }
        try {
            await this._handle.mqttClient?.disconnect();
        }
        catch { }
        this._onClose?.();
    }
}
function toRotateError(r) {
    const code = r?.error || 'rotate_refused';
    if (REVOKED_REASONS.has(code))
        return new RevokedError(code, 'This identity was revoked or deleted.');
    return new RotateError(code, `The service refused the rotation (${code}); the current certificate keeps working.`);
}
export class Asyx {
    static async connect(o = {}) { return new Asyx(o); }
    static credentialsFromEnv(env) { return credentialsFromEnv(env); }
    static credentialsFromDir(dir) { return credentialsFromDir(dir); }
    constructor({ credentials, logger, core } = {}) {
        this.credentials = normalizeCredentials(credentials);
        this.logger = logger || quiet;
        this._core = core || null;
    }
    async _coreModules() {
        if (this._core)
            return this._core;
        const [{ createHttpTunnel }, { setOpenFields }] = await Promise.all([import('#tunnel-core/flows/http.js'), import('#tunnel-core/lib/open-fields.js')]);
        return { createHttpTunnel, setOpenFields };
    }
    async _rotateModules() {
        if (this._core?.sendAppRotate)
            return this._core;
        const [{ sendAppRotate, sendAppRotateConfirm }, { newKeyAndCsr }] = await Promise.all([import('#tunnel-core/flows/identity.js'), import('./rotate-keys.js')]);
        return { sendAppRotate, sendAppRotateConfirm, newKeyAndCsr };
    }
    async rotate(o = {}) {
        if (typeof o?.save !== 'function')
            throw new RotateError('save_required', 'rotate() needs a save(credentials) function to store the new credentials; nothing was changed.');
        const c = this.credentials;
        if ([...open].some((t) => t._identityId === c.identityId))
            throw new RotateError('close_tunnels_first', 'Close this identity\'s tunnels before rotate(), and reopen them after.');
        const { sendAppRotate, sendAppRotateConfirm, newKeyAndCsr } = await this._rotateModules();
        const asCore = coreCredentials;
        const { privateKeyPem, csrPem } = await newKeyAndCsr(c.identityId);
        let r;
        try {
            r = await sendAppRotate({ credentials: asCore(c), command: { csrPem }, logger: this.logger });
        }
        catch (e) {
            if (e?.code === 'computer_clock_wrong')
                throw toSdkError(e);
            throw new RotateError('rotate_unreachable', `Could not reach the service: ${e.message}. Nothing was changed.`);
        }
        if (!r?.ok || !r.certificatePem)
            throw toRotateError(r);
        const next = normalizeCredentials({ identityId: c.identityId, privateKeyPem, certificatePem: r.certificatePem, endpoint: r.endpoint || c.endpoint, caPem: c.caPem });
        try {
            await o.save({ identityId: next.identityId, appId: next.identityId, privateKeyPem: next.privateKeyPem, certificatePem: next.certificatePem, endpoint: next.endpoint });
        }
        catch (e) {
            throw new RotateError('save_failed', `save() failed (${e?.message || e}); the current certificate keeps working and the new one expires unused.`);
        }
        let confirmed;
        try {
            confirmed = await sendAppRotateConfirm({ credentials: asCore(next), command: {}, logger: this.logger });
        }
        catch (e) {
            throw new RotateError('confirm_unreachable', `The new credentials are saved but could not be confirmed: ${e.message}. Run rotate() again or open a tunnel with the saved credentials within the timeout.`);
        }
        if (!confirmed?.ok)
            throw toRotateError(confirmed);
        this.credentials = next;
        this.logger.info?.('asyx.rotated', { identityId: next.identityId });
        return { identityId: next.identityId, appId: next.identityId, privateKeyPem: next.privateKeyPem, certificatePem: next.certificatePem, endpoint: next.endpoint };
    }
    async http(o = {}) {
        const port = Number(o.port);
        if (!Number.isInteger(port) || port < 1 || port > 65535)
            throw new AsyxError('invalid_port', 'http({ port }) needs a port between 1 and 65535.');
        const hostname = o.hostname ? String(o.hostname).trim().toLowerCase() : null;
        const { createHttpTunnel, setOpenFields } = await this._coreModules();
        const c = this.credentials;
        setOpenFields(c.identityId, { clientVersion: CLIENT_VERSION, to: hostname || undefined, replace: o.replace === true });
        const handle = createHttpTunnel({
            credentials: coreCredentials(c),
            localPort: port, secGroupSlug: o.secgroup || null, logger: this.logger, replace: o.replace === true,
        });
        let info;
        try {
            info = await handle.open();
        }
        catch (e) {
            setOpenFields(c.identityId, null);
            throw toSdkError(e);
        }
        const served = String(handle.assignment?.fqdn || handle.assignment?.publicUrl || info?.assignment?.fqdn || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        if (hostname && served && served !== hostname) {
            try {
                await handle.goodbye?.(2000);
                handle.tunnel?.close();
                await handle.mqttClient?.disconnect();
            }
            catch { }
            throw new HostnameNotAssignedError('hostname_not_assigned', `This identity serves ${served}, not ${hostname}.`);
        }
        const tunnel = new Tunnel(handle, info, { hostname: served || hostname, onClose: () => { open.delete(tunnel); setOpenFields(c.identityId, null); } });
        tunnel._identityId = c.identityId;
        open.add(tunnel);
        hookSignals();
        return tunnel;
    }
}
export default Asyx;
