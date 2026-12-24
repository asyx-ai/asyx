import { EXIT } from '../lib/naming.js';
export const GONE = 'asyx service is now asyx app: asyx app create --ref <id> --accepts-agents makes an app that accepts agents, and asyx app list, renew, rekey and remove work on it.';
export default async function cmdService(argv, { err = console.error } = {}) {
    err(GONE);
    return EXIT.USAGE;
}
