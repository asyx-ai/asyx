import type { Transport } from '@asyx/mqtt-core';
import type { AgentTokenRefusal, PublicKey, SignInRefusal } from './index.js';

export interface StandInSettings {
  /** false: Asyx cannot be reached. */
  reachable?: boolean;
  /** false: AWS does not accept the computer's certificate. */
  approved?: boolean;
  /** Agents on or off for the computer. Off: AWS closes the connection at the subscription. */
  agents?: boolean;
  /** The account's plan, its number of agents kept (null: no limit), of active agents and of Onty identities (each left out: no limit), or null for no plan. */
  plan?: { name: string; agents: number | null; active?: number | null; apps?: number | null } | null;
  /** false: the account has no plan Agents & Apps, so an app of one's own (`own: true`) is refused with `no_plan`. Default: true. */
  agentsAndApps?: boolean;
  /**
   * How agents_status on the computer's own identity topics is answered: true as Asyx does (the default), false not at all
   * (an earlier Asyx version), or in place of the stand-in (null as the result: the answer is lost).
   */
  statusQuestion?: boolean | ((message: Record<string, unknown>, context: { standard: () => Record<string, unknown> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null);
  /**
   * How onty_approval on the computer's own identity topics is answered: true as Asyx does (the default: no plan
   * refused, Agents on confirmed, otherwise not_confirmed with the approval page's link and code), false not at all, or in
   * place of the stand-in (null as the result: the answer is lost).
   */
  approvalQuestion?: boolean | ((message: Record<string, unknown>, context: { standard: () => Record<string, unknown> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null);
  /** How many hours a token lasts and after how many getToken asks for a new one. Default: 12 and 6, as Asyx does. */
  tokenHours?: { lasts: number; renewAfter: number };
  /**
   * Refuses every question for a token with this code, in Asyx's words. Without it the stand-in refuses as its state says:
   * no plan, Agents off, a computer not approved, an agent paused, removed or of no Onty; for a visit, an app that is not made here, is removed, or is Onty's.
   */
  tokenRefusal?: AgentTokenRefusal | null;
  /** true: the usage sent with a request for a token is answered `refused`, and the token is given. Default: false, `taken`. */
  usageRefused?: boolean;
  /**
   * When an agent is paused or removed, or Agents goes off, Asyx also stops the agent's certificate. false (the default): not
   * stopped yet, so the question is asked and refused with its code; true: stopped, so AWS refuses the connection, which
   * getToken reports as `agent_stopped`.
   */
  certificatesStopped?: boolean;
  /**
   * Refuses to start a sign-in and to exchange a code, with this code and in Asyx's words. Without it the stand-in refuses as its
   * state says: no plan, a request value it cannot take, too many sign-ins, a code that does not work.
   */
  signInRefusal?: SignInRefusal | null;
  /** Who signs in to Onty on the page. Default: owner@example.com with a passkey. */
  person?: { email: string; how: 'passkey' | 'email' };
  /** Answers in place of the stand-in; null as the result means that the answer is lost. */
  answer?: ((message: Record<string, unknown>, context: { topic: string; standard: () => Promise<Record<string, unknown>> }) => Promise<Record<string, unknown> | null> | Record<string, unknown> | null) | null;
}

/** Every setting can be changed at any time, for example to turn Agents on while a call waits. */
export interface StandIn extends Required<StandInSettings> {
  /** Pass it as the `transport` option of a call. */
  transport: (computer: { id: string }) => Promise<Transport>;
  /** Set `paused` or `removed` on an agent, as the console does. */
  agentsMade: Array<{ agentId: string; name: string; slug: string | null; computerId: string; requestId: string; certificatePem: string; appId?: string; paused?: boolean; removed?: boolean }>;
  /** Set `removed` to true to remove an Onty, as the console does. */
  appsMade: Array<{ appId: string; acceptsAgents: true; own?: true; ref: string; name: string; computerId: string; publicKey: string; certificatePem: string; removed?: boolean }>;
  /**
   * Plays the page at asyx.ai, where the owner is signed in: takes the address of startSignIn with Onty's state added, and gives
   * what the browser brings back to Onty. An address without a state, or of a sign-in that was not started, throws an Error whose
   * `code` is the page's: bad_request, not_started, onty_removed.
   */
  openSignInPage: (address: string) => { code: string; state: string };
  /**
   * The public keys for the stand-in's tickets and tokens: pass them as `keys` to checkSignInTicket and checkAgentToken. They are the stand-in's own, made in this
   * process: a check with Asyx's published keys refuses its tickets. The person's `id` and `account` are 'stand-in'.
   */
  readonly ticketKeys: PublicKey[];
  /** Every message Asyx got. */
  requests: Array<{ topic: string; message: Record<string, unknown> }>;
  connections: number;
  /** Each approval link it gave, its code and its state on the page. */
  approvalLinks: Array<{ ticket: string; code: string; state: 'open' | 'approved' | 'denied' | 'expired'; licence: boolean }>;
  /** The person approves on the page with this code (default: the last link's): Agents goes on. */
  approve(code?: string): void;
}

/** A stand-in for Asyx: tests run without an account and without a network. */
export function createStandIn(settings?: StandInSettings): StandIn;

/** The sentence the stand-in says for an account without the plan, as Asyx says it. */
export const NO_PLAN_SENTENCE: string;
