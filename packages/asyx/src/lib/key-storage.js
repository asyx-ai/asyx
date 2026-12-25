export const KEY_STORAGE = 'file';
export const withKeyStorage = (body, keyStorage = KEY_STORAGE) => ({ ...body, key_storage: keyStorage === 'enclave' ? 'enclave' : KEY_STORAGE });
