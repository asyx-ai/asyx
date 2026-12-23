'use strict';
const { within } = require('./connection.js');
const { problem } = require('./errors.js');
const turns = new Map();
async function inTurn(home, id, { deadline, noAnswer }, act) {
    const key = JSON.stringify([home, id]);
    const before = turns.get(key) ?? Promise.resolve();
    let leave;
    const mine = new Promise((r) => { leave = r; });
    const turn = before.then(() => mine);
    turns.set(key, turn);
    turn.then(() => { if (turns.get(key) === turn)
        turns.delete(key); });
    try {
        if ((await within(before, deadline - Date.now())).late)
            throw problem(noAnswer);
        return await act();
    }
    finally {
        leave();
    }
}
module.exports = { inTurn };
