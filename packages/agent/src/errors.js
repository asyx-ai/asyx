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
const here = (text, platform = process.platform) => (platform !== 'win32' ? text : text
    .replace(/\b([Tt])h(?:e|is) Mac's (?:chip|Secure Enclave)/g, "$1his computer's chip").replace(/\b([Tt])his Mac\b/g, '$1his computer'));
const MESSAGES = Object.freeze({
    not_set_up: 'This computer is not set up yet. Run asyx setup.',
    key_try_again: here("The Mac's chip does not answer now: try again."),
    key_run_setup: here('This key does not work on this Mac: run asyx setup.'),
    key_reinstall_asyx: 'The asyx key helper is missing, does not start or is too old: install asyx again.',
    incomplete: 'Files that asyx setup keeps on this computer are missing. Run asyx setup again.',
    not_approved: "Asyx did not accept this computer's certificate. If the computer was removed from your account, run asyx setup again.",
    agents_off: 'Agents are off for this computer. Turn them on in the Asyx console.',
    agents_off_with_plan: "Agents are off for this computer. Turn them on for it on the Computers page of the Asyx console.",
    unreachable: 'Asyx cannot be reached. Check the network connection and try again.',
    no_answer: 'Asyx did not answer in time. Try again with the same slug, or again with none; it does not make a second agent.',
    no_answer_onty: 'Asyx did not answer in time. Try again with the same ref; it does not make a second Onty.',
    no_answer_asked: 'Asyx did not answer in time. Try again.',
    key_missing: "Onty's key is missing on this computer, so its identity cannot be used here. Remove this Onty in the Asyx console and create it again. Removing it also removes its agents.",
    app_not_here: 'This app is not on this computer. asyx app list shows the ones that are.',
    chip_not_available: here("The Mac's chip cannot keep a key here now, so nothing was changed: --key file gives the app a key in a file."),
    module_too_old: "The app's key is kept in a newer form than this program can read: upgrade the program.",
    app_files_missing: "Files of this Onty's identity are missing or broken on this computer. Run asyx app create again with the same ref: it gives the same identity and puts them back.",
    app_stopped: "Asyx does not accept Onty's certificate now. Agents are off for this computer, or the computer or this Onty was removed. asyx status says how the computer stands, and asyx app list shows its apps.",
    no_answer_own_app: 'Asyx did not answer in time. Try again with the same ref; it does not make a second app.',
    own_app_key_missing: "This app's key is missing on this computer, so its identity cannot be used here. asyx app rekey with its id gives it a new key and certificate.",
    own_app_files_missing: "Files of this app's identity are missing or broken on this computer. Run asyx app create again with the same ref: it gives the same identity and puts them back.",
    own_app_key_here: "This app's key is on this computer, so nothing was changed. To give it a new key and certificate, run asyx app renew with its id.",
    own_app_stopped: "Asyx does not accept this app's certificate now. Agents are off for this computer, or the computer or this app was removed. asyx status says how the computer stands, and asyx app list shows its apps.",
    agent_not_here: 'This agent is not on this computer.',
    agent_not_found: 'No agent of this computer has this slug or name. asyx agent list shows them.',
    agent_not_known_here: 'Asyx cannot be asked now, and the values kept on this computer, which may be old, do not say which agent this is. Try again, or give the id of the agent.',
    agent_key_missing: "This agent's key is missing on this computer, so its identity cannot be used here. Remove this agent in the Asyx console and create a new one.",
    agent_files_missing: "Files of this agent's identity are missing or broken on this computer. Remove this agent in the Asyx console and create a new one.",
    agent_removed: 'This agent was removed. Removing an agent is for good.',
    app_removed: 'The app this agent belongs to was removed, and the agent with it. asyx app list shows the apps of this computer.',
    agent_stopped: "Asyx does not accept this agent's certificate now. The agent is paused or was removed, its app was removed, Agents are off for this computer, or the computer was removed. Open the page Agents in the Asyx console to see which.",
    app_unreachable: 'This app cannot be reached, or it did not answer in time. Check its address and try again.',
    no_card: 'This address shows no card of an app that accepts agents, so no token was asked for.',
    other_address: 'The card at this address names another address, so no token was asked for.',
    renewal_running: 'Another asyx command is renewing this certificate. Try again in a moment.',
    agent_key_here: "This agent's key is on this computer, so nothing was changed. To give it a new key and certificate, run asyx agent renew with its id.",
    app_key_here: "Onty's key is on this computer, so nothing was changed. To give it a new key and certificate, run asyx app renew with its id.",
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
    apps_limit_reached: 'limit_reached',
    no_plan: 'no_plan',
    too_many_apps: 'limit_reached',
    app_other_kind: 'app_other_kind',
    ref_on_other_computer: 'ref_on_other_computer',
    app_needed: 'app_needed',
    app_not_here: 'app_not_here',
    bad_slug: 'bad_slug',
    slug_taken: 'slug_taken',
    agent_not_here: 'agent_not_here',
});
const problem = (code, more) => new AsyxAgentError({ no_answer: 'unreachable', no_answer_onty: 'unreachable', no_answer_own_app: 'unreachable', own_app_key_missing: 'key_missing', own_app_files_missing: 'app_not_here', own_app_key_here: 'key_here', own_app_stopped: 'app_stopped', no_answer_asked: 'unreachable', no_answer_sign_in: 'unreachable', incomplete: 'not_set_up', app_files_missing: 'app_not_here', agent_key_missing: 'key_missing', agent_files_missing: 'agent_not_here', agent_not_found: 'agent_not_here', agent_not_known_here: 'agent_not_here', agents_off_with_plan: 'agents_off', renewal_running: 'folder_busy', agent_key_here: 'key_here', app_key_here: 'key_here' }[code] || code, MESSAGES[code], more);
function refusalFrom(data) {
    const reason = data?.error === 'plan_refused' && typeof data.reason === 'string' ? data.reason : typeof data?.error === 'string' ? data.error : undefined;
    const message = typeof data?.message === 'string' && data.message ? data.message : `Asyx refused the request${reason ? ` (${reason})` : ''}.`;
    const code = reason && Object.hasOwn(CODE_OF, reason) ? CODE_OF[reason] : 'refused';
    const said = (k) => (typeof data?.[k] === 'string' ? data[k] : undefined);
    return new AsyxAgentError(code, message, { reason, asyxCode: said('error'), link: said('link'), approvalCode: said('code'), planKind: said('kind'), limit: data?.limit, plan: data?.plan, ontys: data?.ontys, computerId: data?.computerId, computerName: data?.computerName });
}
module.exports = { AsyxAgentError, MESSAGES, problem, refusalFrom, here };
