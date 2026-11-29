import { z } from "zod";
export const Envelope = z.object({
    type: z.enum(["setup_required", "open_ack", "open_reject", "error"]),
    v: z.literal(1),
    requestId: z.string().min(1),
    ts: z.number().int().positive(),
    data: z.unknown(),
});
export const SetupRequired = Envelope.extend({
    type: z.literal("setup_required"),
    data: z.object({ reason: z.string().optional() }),
});
export const OpenAck = Envelope.extend({
    type: z.literal("open_ack"),
    data: z.object({
        relayId: z.string().min(1),
        leaseMs: z.number().int().positive(),
        assignment: z.object({
            jwt: z.string().min(10),
            fqdn: z.string().min(1),
            proto: z.string().min(1),
            path: z.string().min(1),
            kid: z.string().optional(),
            alg: z.string().optional(),
            exp: z.number().optional(),
        }),
    }),
});
export const OpenAckLegacy = Envelope.extend({
    type: z.literal("open_ack"),
    data: z.object({
        relayId: z.string().min(1),
        jwt: z.string().min(10),
        leaseMs: z.number().int().positive(),
    }),
});
export const OpenReject = Envelope.extend({
    type: z.literal("open_reject"),
    data: z.object({
        reason: z.string().min(1),
    }),
});
export const ErrorEvt = Envelope.extend({
    type: z.enum(["error"]),
    data: z.object({
        code: z.string().min(1),
        msg: z.string().optional(),
    }),
});
export const AnyEvt = z.union([SetupRequired, OpenAck, OpenAckLegacy, OpenReject, ErrorEvt]);
