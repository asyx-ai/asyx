'use strict';
class AsyxAgentError extends Error {
    constructor(code, message, more = {}) {
        super(message);
        this.name = 'AsyxAgentError';
        this.code = code;
        for (const [k, v] of Object.entries(more))
            if (v !== undefined)
                this[k] = v;
    }
}
const MESSAGES = Object.freeze({
    not_set_up: 'This computer is not set up yet. Run asyx setup.',
    incomplete: 'Files that asyx setup keeps on this computer are missing. Run asyx setup again.',
    not_approved: "Asyx did not accept this computer's certificate. If the computer was removed from your account, run asyx setup again.",
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console.',
    agents_off_with_plan: "Agents are off for this computer. Turn them on for it on the Computers page of the Asyx console.",
    unreachable: 'Asyx cannot be reached. Check the network connection and try again.',
    no_answer: 'Asyx did not answer in time. Try again with the same name; it does not make a second agent.',
    bad_answer: 'Asyx gave an answer that does not fit the request. Try again.',
});
const CODE_OF = Object.freeze({
    agents_off: 'agents_off',
    no_onty_plan: 'no_plan',
    agents_limit_reached: 'limit_reached',
    unknown_command: 'version_too_old',
    not_an_active_computer: 'not_approved',
    identity_refused: 'not_approved',
});
const problem = (code, more) => new AsyxAgentError({ no_answer: 'unreachable', incomplete: 'not_set_up', agents_off_with_plan: 'agents_off' }[code] || code, MESSAGES[code], more);
function refusalFrom(data) {
    const reason = typeof data?.error === 'string' ? data.error : undefined;
    const message = typeof data?.message === 'string' && data.message ? data.message : `Asyx refused the request${reason ? ` (${reason})` : ''}.`;
    const code = reason && Object.hasOwn(CODE_OF, reason) ? CODE_OF[reason] : 'refused';
    return new AsyxAgentError(code, message, { reason, limit: data?.limit, plan: data?.plan });
}
module.exports = { AsyxAgentError, MESSAGES, problem, refusalFrom };
