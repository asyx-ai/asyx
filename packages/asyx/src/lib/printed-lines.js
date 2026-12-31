import os from 'node:os';
import path from 'node:path';
const onWindows = (platform) => platform === 'win32';
export const inHome = (rel, { home = os.homedir(), platform = process.platform } = {}) => (onWindows(platform) ? path.win32.join(home, ...rel.split('/')) : `~/${rel}`);
export const npmWord = (platform = process.platform) => (onWindows(platform) ? 'npm.cmd' : 'npm');
const literal = (file) => {
    const text = `'${file.replace(/'/g, "''").replace(/[$`%\u2018-\u201f]/g, (sign) => `'+[char]${sign.charCodeAt(0)}+'`)}'`;
    return text.includes("'+[char]") ? `(${text})` : text;
};
export const windowsRemoveLine = (files) => `powershell -NoProfile -Command "Remove-Item -Recurse -Force -LiteralPath ${files.map(literal).join(', ')}"`;
export const typedAgain = (words, platform = process.platform) => words.map((w) => (onWindows(platform) && !/^[\w.:=/\\@+-]+$/.test(w) ? `"${w}"` : w)).join(' ');
