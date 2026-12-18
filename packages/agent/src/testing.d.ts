import type { Transport } from '@asyx/mqtt-core';

export interface StandInSettings {
  /** false: Asyx cannot be reached. */
  reachable?: boolean;
  /** false: AWS does not accept the computer's certificate. */
  approved?: boolean;
  /** Agents on or off for the computer. Off: AWS closes the connection at the subscription. */
  agents?: boolean;
  /** The account's plan, its number of agents kept (null: no limit), of active agents and of Onty identities (each left out: no limit), or null for no plan. */
  plan?: { name: string; agents: number | null; active?: number | null; services?: number | null } | null;
  /**
   * How agents_status on the computer's own identity topics is answered: true as Asyx does (the default), false not at all
   * (an earlier Asyx version), or in place of the stand-in (null as the result: the answer is lost).
   */
  statusQuestion?: boolean | ((message: Record<string, unknown>, context: { standard: () => Record<string, unknown> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null);
  /** Answers in place of the stand-in; null as the result means that the answer is lost. */
  answer?: ((message: Record<string, unknown>, context: { topic: string; standard: () => Promise<Record<string, unknown>> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null) | null;
}

/** Every setting can be changed at any time, for example to turn Agents on while a call waits. */
export interface StandIn extends Required<StandInSettings> {
  /** Pass it as the `transport` option of a call. */
  transport: (computer: { id: string }) => Promise<Transport>;
  agentsMade: Array<{ agentId: string; name: string; computerId: string; requestId: string; certificatePem: string; serviceId?: string }>;
  /** Set `removed` to true to remove an Onty, as the console does. */
  servicesMade: Array<{ serviceId: string; kind: 'onty'; ref: string; name: string; computerId: string; publicKey: string; certificatePem: string; removed?: boolean }>;
  /** Every message Asyx got. */
  requests: Array<{ topic: string; message: Record<string, unknown> }>;
  connections: number;
}

/** A stand-in for Asyx: tests run without an account and without a network. */
export function createStandIn(settings?: StandInSettings): StandIn;

/** The sentence the stand-in says for an account without the plan, as Asyx says it. */
export const NO_PLAN_SENTENCE: string;
