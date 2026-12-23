import { dailyCheck } from './upgrade.js';
try {
    await dailyCheck();
}
catch {
    process.exitCode = 1;
}
