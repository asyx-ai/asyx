'use strict';
const os = require('node:os');
const { readComputer } = require('./computer.js');
const { openLink } = require('./connection.js');
const { problem, refusalFrom } = require('./errors.js');
const TIMEOUT_MS = 60_000;
const WAIT_FOR_AGENTS_MS = 20_000;
const FOUND = Object.freeze({
    bad_request: { approved: 'yes', agents: 'yes', ontyPlan: 'yes' },
    no_onty_plan: { approved: 'yes', agents: 'yes', ontyPlan: 'no' },
    agents_off: { approved: 'yes', agents: 'no', ontyPlan: 'yes' },
    not_an_active_computer: { approved: 'no', agents: 'no', ontyPlan: 'unknown' },
    identity_refused: { approved: 'no', agents: 'no', ontyPlan: 'unknown' },
});
async function computerStatus({ home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_FOR_AGENTS_MS, onWait, transport } = {}) {
    const deadline = Date.now() + timeoutMs;
    const computer = readComputer(home);
    const answer = (found, error = null) => ({ setUp: computer.setUp, computerId: computer.id, ...found, error: error && { code: error.code, message: error.message } });
    if (!computer.setUp)
        return answer({ approved: 'no', agents: 'no', ontyPlan: 'unknown' });
    const unknown = { approved: 'unknown', agents: 'unknown', ontyPlan: 'unknown' };
    if (!computer.complete)
        return answer(unknown, problem('incomplete'));
    let link;
    try {
        link = await openLink(computer, { transport, deadline, waitForAgentsMs, onWait });
    }
    catch (e) {
        if (e.code === 'agents_off')
            return answer({ approved: 'yes', agents: 'no', ontyPlan: 'unknown' });
        if (e.code === 'not_approved')
            return answer({ approved: 'no', agents: 'no', ontyPlan: 'unknown' }, e);
        return answer(unknown, e);
    }
    try {
        const data = await link.ask('create', {}, Math.min(20_000, deadline - Date.now()));
        if (data && Object.hasOwn(FOUND, data.error))
            return answer(FOUND[data.error], FOUND[data.error].approved === 'no' ? refusalFrom(data) : null);
        return answer({ approved: 'yes', agents: 'yes', ontyPlan: 'unknown' }, data ? refusalFrom(data) : problem('unreachable'));
    }
    finally {
        await link.close();
    }
}
module.exports = { computerStatus };
