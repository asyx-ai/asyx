export function endWith(code) {
    if (process.platform !== 'win32')
        process.exit(code);
    process.exitCode = code;
    setTimeout(() => process.exit(code), 100).unref();
}
