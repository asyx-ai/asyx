import { EventEmitter } from 'node:events';
export const STATES = Object.freeze(['opening', 'live', 'reconnecting', 'renewed', 'closed']);
export class LifecycleEmitter extends EventEmitter {
    state = null;
    emit(name, ...args) {
        if (name === 'error')
            throw new TypeError("LifecycleEmitter never emits 'error'; use setState('closed', { error })");
        return super.emit(name, ...args);
    }
    setState(state, detail = {}) {
        if (!STATES.includes(state))
            throw new TypeError(`unknown tunnel state: ${state}`);
        if (this.state === 'closed')
            return;
        this.state = state;
        super.emit('state', { state, ...detail });
        super.emit(state, detail);
    }
    warn(code, detail = {}) {
        super.emit('warning', { code, ...detail });
    }
}
