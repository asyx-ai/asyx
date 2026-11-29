export class ClientPolicy {
    canSubscribe(topic) {
        return /^asyx\/tunnel\/clients\/[^/]+\/control\/#$/.test(topic);
    }
    canPublish() {
        return false;
    }
}
