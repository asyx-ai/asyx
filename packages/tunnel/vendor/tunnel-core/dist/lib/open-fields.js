import os from 'node:os';
function versionField() {
    const v = (process.env.ASYX_CLIENT_VERSION || '').trim();
    return /^[0-9A-Za-z.@+-]{1,40}$/.test(v) ? { clientVersion: v } : {};
}
function targetField() {
    const v = (process.env.ASYX_TUNNEL_TO || '').trim().toLowerCase();
    return /^[a-z0-9.-]{3,253}$/.test(v) ? { to: v } : {};
}
function hostField() {
    let h = '';
    try {
        h = (process.env.ASYX_HOST_NAME || os.hostname() || '').trim();
    }
    catch {
        h = '';
    }
    h = h.replace(/\.local$/i, '').replace(/[^\w .'()-]/g, '').slice(0, 64);
    return h ? { host: h } : {};
}
function replaceField() {
    return process.env.ASYX_TUNNEL_REPLACE === '1' ? { replace: true } : {};
}
const openFieldsById = new Map();
export function setOpenFields(clientId, fields) {
    if (!clientId)
        return;
    if (!fields) {
        openFieldsById.delete(clientId);
        return;
    }
    const out = {};
    if (typeof fields.clientVersion === 'string' && /^[0-9A-Za-z.@+-]{1,40}$/.test(fields.clientVersion))
        out.clientVersion = fields.clientVersion;
    if (typeof fields.to === 'string' && /^[a-z0-9.-]{3,253}$/.test(fields.to.trim().toLowerCase()))
        out.to = fields.to.trim().toLowerCase();
    if (fields.replace === true)
        out.replace = true;
    openFieldsById.set(clientId, out);
}
export function getOpenFields(clientId) {
    const own = openFieldsById.get(clientId);
    const fields = { ...versionField(), ...targetField(), ...hostField(), ...replaceField() };
    if (own) {
        if (own.clientVersion)
            fields.clientVersion = own.clientVersion;
        if (own.to)
            fields.to = own.to;
        else
            delete fields.to;
        if (own.replace)
            fields.replace = true;
        else
            delete fields.replace;
    }
    return fields;
}
