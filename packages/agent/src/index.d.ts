import type { Transport } from '@asyx/mqtt-core';

/**
 * Why a call was refused:
 * - `not_set_up`: run `asyx setup` on this computer (or again, when some of its files are missing)
 * - `not_approved`: the computer is no longer on the account
 * - `agents_off`: Agents are off for this computer
 * - `no_plan`: agents are not enabled for the account (no plan that includes agents); `message` is Asyx's sentence
 * - `limit_reached`: the plan's number of agents is in use
 * - `version_too_old`: Asyx does not know this request; update
 * - `unreachable`: Asyx cannot be reached or did not answer in time
 * - `bad_answer`: the answer does not fit the request; try again
 * - `folder_busy`: another asyx command is writing in ~/.asyx; try again
 * - `refused`: any other refusal; `reason` and `message` are Asyx's own
 */
export type AsyxAgentErrorCode =
  | 'not_set_up' | 'not_approved' | 'agents_off' | 'no_plan' | 'limit_reached'
  | 'version_too_old' | 'unreachable' | 'bad_answer' | 'folder_busy' | 'refused';

export class AsyxAgentError extends Error {
  readonly name: 'AsyxAgentError';
  readonly code: AsyxAgentErrorCode;
  /** Asyx's own reason, as it came, when Asyx answered. */
  readonly reason?: string;
  readonly limit?: number;
  readonly plan?: string;
}

export interface CallOptions {
  /** The user's home folder, which holds .asyx. Default: this user's. */
  home?: string;
  /** The whole call ends within this time. Default: 90 seconds for createAgent, 60 for computerStatus. */
  timeoutMs?: number;
  /** How long to go on trying while Agents looks off, because it takes a moment after it is turned on. Default: 20 seconds. */
  waitForAgentsMs?: number;
  /**
   * Called once when that waiting starts. `ontyPlan` is 'yes' when Asyx said the account has the plan, so the switch is on
   * the console's Computers page; it is left out when that is not known.
   */
  onWait?: (wait: { seconds: number; ontyPlan?: 'yes' }) => void;
  /** Another connection than AWS IoT's: the stand-in of @asyx/agent/testing. */
  transport?: (computer: { id: string }) => Transport | Promise<Transport>;
}

export interface CreatedAgent {
  /** The agent's id, agent_ and 12 characters. */
  id: string;
  name: string;
  /** The computer that created it. */
  computerId: string;
  /** The folder with its key and certificate, ~/.asyx/agents/<id>. The key never leaves this computer. */
  dir: string;
}

/**
 * Creates an agent on the account of this computer. Refusals are thrown as AsyxAgentError. After `unreachable`, call it
 * again with the same name: it sends the same request and does not make a second agent.
 */
export function createAgent(options?: CallOptions & { name?: string }): Promise<CreatedAgent>;

export type Known = 'yes' | 'no' | 'unknown';

export interface ComputerStatus {
  /** asyx setup was finished here: the computer's certificate and key are in ~/.asyx/certs/<id>/. */
  setUp: boolean;
  computerId: string | null;
  approved: Known;
  /** Agents is on for this computer. */
  agents: Known;
  /** The account has the Onty plan (the plan that includes agents). Earlier Asyx versions could not say it while Agents is off. */
  ontyPlan: Known;
  /** Only when ontyPlan is 'no': Asyx's sentence for the person, as it came (where to get the plan). */
  ontyPlanMessage?: string;
  error: { code: AsyxAgentErrorCode; message: string } | null;
}

/** How this computer stands with Asyx. It asks nothing on a computer that is not set up. */
export function computerStatus(options?: CallOptions): Promise<ComputerStatus>;
