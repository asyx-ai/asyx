export const KEY_STORAGE = 'file';
export const withKeyStorage = (body, keyStorage = KEY_STORAGE) => ({ ...body, key_storage: keyStorage === 'enclave' ? 'enclave' : KEY_STORAGE });
export const here = (text, platform = process.platform) => (platform !== 'win32' ? text : text
    .replace(/\b([Tt])h(?:e|is) Mac's (?:chip|Secure Enclave)/g, "$1his computer's chip").replace(/\b([Tt])his Mac\b/g, '$1his computer'));
