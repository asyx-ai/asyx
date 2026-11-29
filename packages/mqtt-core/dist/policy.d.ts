export interface Policy {
    canPublish(kindOrTopic: string): boolean;
    canSubscribe(kindOrTopic: string): boolean;
}
export declare const AllowAllPolicy: Policy;
