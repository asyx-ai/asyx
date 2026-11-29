export interface TopicMap {
    format(kind: string, params: Record<string, string>): string;
    match(topic: string): {
        kind: string;
        params: Record<string, string>;
    } | null;
}
