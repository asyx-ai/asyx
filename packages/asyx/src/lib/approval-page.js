import open from 'open';
export const codeInWords = (code) => `The page will ask for this code:\n\n\n  ${code}\n\n`;
export const atTerminal = () => Boolean(process.stdin.isTTY && process.stderr.isTTY);
export async function openPage(url, openImpl = open) {
    try {
        await null;
        const child = await openImpl(url);
        child?.on?.('error', () => { });
    }
    catch { }
}
