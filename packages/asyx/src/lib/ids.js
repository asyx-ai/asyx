import crypto from 'node:crypto';
export function newTicket() {
    return crypto.randomBytes(16).toString('hex');
}
