import { setOpenRejectReporter } from '#tunnel-core/mqtt/events/handlers.js';
import { SENTENCES, SILENT, plainRefusal } from '../lib/refusal-sentences.js';
const EXIT = { port_changed_retry: 75 };
export function printOpenReject({ code, reason, data }) {
    const d = data || {};
    if (SILENT.includes(code))
        return;
    if (!Object.hasOwn(SENTENCES, code)) {
        process.stdout.write(`${plainRefusal(d, reason)}\n`);
        return;
    }
    const end = (more) => {
        process.stderr.write(`${SENTENCES[code]({ ...d, ...more }, reason)}\n`);
        process.exit(EXIT[code] || 1);
    };
    if (code === 'identity_inactive' && process.env.ASYX_APP_ID) {
        import('./app.js').then((m) => m.explainAppFailure(process.env.ASYX_APP_ID)).catch(() => false).then((said) => {
            if (said)
                process.exit(1);
            else
                end({ app: true });
        });
        return;
    }
    end({ app: false });
}
setOpenRejectReporter(printOpenReject);
