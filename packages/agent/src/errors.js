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
    no_answer_onty: 'Asyx did not answer in time. Try again with the same ref; it does not make a second Onty.',
    no_answer_asked: 'Asyx did not answer in time. Try again.',
    key_missing: "Onty's key is missing on this computer, so its identity cannot be used here. Remove this Onty in the Asyx console and create it again. Removing it also removes its agents.",
    service_not_here: 'This Onty is not on this computer. asyx service list shows the ones that are.',
    service_files_missing: "Files of this Onty's identity are missing or broken on this computer. Create it again with the same ref: it gives the same identity and puts them back.",
    service_stopped: "Asyx does not accept Onty's certificate now. Agents are off for this computer, or the computer or this Onty was removed. asyx status says how the computer stands.",
    agent_not_here: 'This agent is not on this computer.',
    agent_key_missing: "This agent's key is missing on this computer, so its identity cannot be used here. Remove this agent in the Asyx console and create a new one.",
    agent_files_missing: "Files of this agent's identity are missing or broken on this computer. Remove this agent in the Asyx console and create a new one.",
    agent_stopped: "Asyx does not accept this agent's certificate now. The agent is paused or was removed, its Onty was removed, Agents are off for this computer, or the computer was removed. Open the page Agents in the Asyx console to see which.",
    renewal_running: 'Another asyx command is renewing this certificate. Try again in a moment.',
    agent_key_here: "This agent's key is on this computer, so nothing was changed. To give it a new key and certificate, run asyx agent renew with its id.",
    service_key_here: "Onty's key is on this computer, so nothing was changed. To give it a new key and certificate, run asyx service renew with its id.",
    no_answer_sign_in: 'Asyx did not answer in time. Start the sign-in again.',
    keys_unreachable: "Asyx's public keys cannot be read now, so the ticket was not checked. Check the network connection and try again in a moment.",
    bad_answer: 'Asyx gave an answer that does not fit the request. Try again.',
});
const CODE_OF = Object.freeze({
    agents_off: 'agents_off',
    no_onty_plan: 'no_plan',
    agents_limit_reached: 'limit_reached',
    unknown_command: 'version_too_old',
    not_an_active_computer: 'not_approved',
    identity_refused: 'not_approved',
    services_limit_reached: 'limit_reached',
    ref_on_other_computer: 'ref_on_other_computer',
    service_needed: 'service_needed',
    service_not_here: 'service_not_here',
});
const problem = (code, more) => new AsyxAgentError({ no_answer: 'unreachable', no_answer_onty: 'unreachable', no_answer_asked: 'unreachable', no_answer_sign_in: 'unreachable', incomplete: 'not_set_up', service_files_missing: 'service_not_here', agent_key_missing: 'key_missing', agent_files_missing: 'agent_not_here', agents_off_with_plan: 'agents_off', renewal_running: 'folder_busy', agent_key_here: 'key_here', service_key_here: 'key_here' }[code] || code, MESSAGES[code], more);
function refusalFrom(data) {
    const reason = typeof data?.error === 'string' ? data.error : undefined;
    const message = typeof data?.message === 'string' && data.message ? data.message : `Asyx refused the request${reason ? ` (${reason})` : ''}.`;
    const code = reason && Object.hasOwn(CODE_OF, reason) ? CODE_OF[reason] : 'refused';
    return new AsyxAgentError(code, message, { reason, limit: data?.limit, plan: data?.plan, ontys: data?.ontys, computerId: data?.computerId, computerName: data?.computerName });
}
module.exports = { AsyxAgentError, MESSAGES, problem, refusalFrom };
