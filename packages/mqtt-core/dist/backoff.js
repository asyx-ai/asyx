export function nextDelayMs(prev, base, cap) {
    const min = base;
    const max = Math.min(cap, prev * 3);
    return Math.floor(min + Math.random() * (max - min));
}
