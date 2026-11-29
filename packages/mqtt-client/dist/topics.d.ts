export declare const controlBase: (clientId: string) => string;
export declare const controlWildcard: (clientId: string) => string;
export declare const controlOpen: (clientId: string) => string;
export declare const controlClose: (clientId: string) => string;
export declare const controlStatus: (clientId: string) => string;
export declare const controlCmdRequest: (clientId: string) => string;
export declare const ClientTopics: {
    base: (clientId: string) => string;
    subWildcard: (clientId: string) => string;
    open: (clientId: string) => string;
    close: (clientId: string) => string;
    status: (clientId: string) => string;
};
