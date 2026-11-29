export const controlBase = (clientId) => `asyx/tunnel/clients/${clientId}/control`;
export const controlWildcard = (clientId) => `${controlBase(clientId)}/#`;
export const controlOpen = (clientId) => `${controlBase(clientId)}/open`;
export const controlClose = (clientId) => `${controlBase(clientId)}/close`;
export const controlStatus = (clientId) => `${controlBase(clientId)}/status`;
export const controlCmdRequest = (clientId) => `${controlBase(clientId)}/cmd/request`;
export const ClientTopics = {
    base: controlBase,
    subWildcard: controlWildcard,
    open: controlOpen,
    close: controlClose,
    status: controlStatus,
};
