import type { Transport } from '@asyx/mqtt-core';

export interface StandInSettings {
  /** false: Asyx cannot be reached. */
  reachable?: boolean;
  /** false: AWS does not accept the computer's certificate. */
  approved?: boolean;
  /** Agents on or off for the computer. Off: AWS closes the connection at the subscription. */
  agents?: boolean;
  /** The account's plan and its number of agents (null: no limit), or null for no plan. */
  plan?: { name: string; agents: number | null } | null;
  /** Answers in place of the stand-in; null as the result means that the answer is lost. */
  answer?: ((message: Record<string, unknown>, context: { topic: string; standard: () => Promise<Record<string, unknown>> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null) | null;
}

/** Every setting can be changed at any time, for example to turn Agents on while a call waits. */
export interface StandIn extends Required<StandInSettings> {
  /** Pass it as the `transport` option of a call. */
  transport: (computer: { id: string }) => Promise<Transport>;
  agentsMade: Array<{ agentId: string; name: string; computerId: string; requestId: string; certificatePem: string }>;
  /** Every message Asyx got. */
  requests: Array<{ topic: string; message: Record<string, unknown> }>;
  connections: number;
}

/** A stand-in for Asyx: tests run without an account and without a network. */
export function createStandIn(settings?: StandInSettings): StandIn;
