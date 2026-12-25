'use strict';
const os = require('node:os');
const { readComputer } = require('./computer.js');
const { openLink, askAgentsStatus } = require('./connection.js');
const { AGENT } = require('./create.js');
const { APP } = require('./service.js');
const { settle } = require('./renew.js');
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
const NOT_APPROVED = ['identity_refused', 'devices_only', 'device_inactive'];
async function computerStatus({ home = os.homedir(), timeoutMs = TIMEOUT_MS, waitForAgentsMs = WAIT_FOR_AGENTS_MS, onWait, transport } = {}) {
    const deadline = Date.now() + timeoutMs;
    const computer = readComputer(home);
    const answer = (found, error = null) => ({ setUp: computer.setUp, computerId: computer.id, ...(computer.setUp ? { key_storage: computer.keyStorage } : {}), ...found, error: error && { code: error.code, message: error.message } });
    if (!computer.setUp)
        return answer({ approved: 'no', agents: 'no', ontyPlan: 'unknown' });
    const unknown = { approved: 'unknown', agents: 'unknown', ontyPlan: 'unknown' };
    if (!computer.complete)
        return answer(unknown, problem('incomplete'));
    for (const kind of [AGENT, APP])
        await settle(kind, { home, transport, deadline });
    const withPlan = (found, message) => ({ ...found, ...(found.ontyPlan === 'no' && typeof message === 'string' && message ? { ontyPlanMessage: message } : {}) });
    const q = await askAgentsStatus(computer, { transport, deadline });
    if (['key_try_again', 'key_run_setup', 'key_reinstall_asyx'].includes(q.failed))
        return answer(unknown, problem(q.failed));
    if (q.failed === 'not_approved')
        return answer({ approved: 'no', agents: 'no', ontyPlan: 'unknown' }, problem('not_approved'));
    if (q.data?.ok === true && (q.data.agents === 'on' || q.data.agents === 'off') && (q.data.ontyPlan === 'yes' || q.data.ontyPlan === 'no')) {
        const hint = typeof q.data.ontyHint === 'string' && q.data.ontyHint ? { ontyHint: q.data.ontyHint } : {};
        return answer({ ...withPlan({ approved: 'yes', agents: q.data.agents === 'on' ? 'yes' : 'no', ontyPlan: q.data.ontyPlan }, q.data.message), ...hint });
    }
    if (q.data && NOT_APPROVED.includes(q.data.error))
        return answer({ approved: 'no', agents: 'no', ontyPlan: 'unknown' }, problem('not_approved', { reason: q.data.error }));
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
            return answer(withPlan(FOUND[data.error], data.message), FOUND[data.error].approved === 'no' ? refusalFrom(data) : null);
        return answer({ approved: 'yes', agents: 'yes', ontyPlan: 'unknown' }, data ? refusalFrom(data) : problem('unreachable'));
    }
    finally {
        await link.close();
    }
}
module.exports = { computerStatus };
