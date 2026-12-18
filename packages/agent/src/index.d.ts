import type { Transport } from '@asyx/mqtt-core';

/**
 * Why a call was refused:
 * - `not_set_up`: run `asyx setup` on this computer (or again, when some of its files are missing)
 * - `not_approved`: the computer is no longer on the account
 * - `agents_off`: Agents are off for this computer
 * - `no_plan`: agents are not enabled for the account (no plan that includes agents); `message` is Asyx's sentence
 * - `limit_reached`: the plan's number of agents, or of Onty identities, is in use
 * - `service_needed`: more than one Onty is on this computer; name the one the agent belongs to (`ontys` lists them)
 * - `service_not_here`: that Onty is not on this computer
 * - `ref_on_other_computer`: this Onty has its identity on another computer of the account (`computerId`, `computerName`)
 * - `key_missing`: Onty's key is missing on this computer; remove that Onty in the Asyx console and create it again
 * - `service_stopped`: Asyx does not accept Onty's certificate now (Agents off, or the computer or the Onty was removed)
 * - `version_too_old`: Asyx does not know this request; update
 * - `unreachable`: Asyx cannot be reached or did not answer in time
 * - `bad_answer`: the answer does not fit the request; try again
 * - `folder_busy`: another asyx command is writing in ~/.asyx; try again
 * - `refused`: any other refusal; `reason` and `message` are Asyx's own
 */
export type AsyxAgentErrorCode =
  | 'not_set_up' | 'not_approved' | 'agents_off' | 'no_plan' | 'limit_reached'
  | 'service_needed' | 'service_not_here' | 'ref_on_other_computer' | 'key_missing' | 'service_stopped'
  | 'version_too_old' | 'unreachable' | 'bad_answer' | 'folder_busy' | 'refused';

export class AsyxAgentError extends Error {
  readonly name: 'AsyxAgentError';
  readonly code: AsyxAgentErrorCode;
  /** Asyx's own reason, as it came, when Asyx answered. */
  readonly reason?: string;
  readonly limit?: number;
  readonly plan?: string;
  /** With `key_missing`: the Onty that Asyx has for this ref. */
  readonly serviceId?: string;
  /** With `service_needed`, the Ontys of this computer; with a full plan, those that hold its places. */
  readonly ontys?: ReadonlyArray<{ serviceId: string; name: string; computerId?: string; computer?: string }>;
  /** With `ref_on_other_computer`: the computer that has the identity. */
  readonly computerId?: string;
  readonly computerName?: string;
}

export interface CallOptions {
  /** The user's home folder, which holds .asyx. Default: this user's. */
  home?: string;
  /** The whole call ends within this time. Default: 90 seconds for createAgent and createService, 60 for the others. */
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
  /** The Onty it belongs to, when there is one. */
  serviceId?: string;
}

/**
 * Creates an agent on the account of this computer. Refusals are thrown as AsyxAgentError. After `unreachable`, call it
 * again with the same name: it sends the same request and does not make a second agent.
 *
 * `service` is the id of the Onty the agent belongs to, one on this computer. Without it the agent belongs to the one Onty on
 * the computer; with more than one the call is refused with `service_needed`; with none the agent belongs to no Onty yet.
 */
export function createAgent(options?: CallOptions & { name?: string; service?: string }): Promise<CreatedAgent>;

export interface CreatedService {
  /** Onty's id at Asyx, service_ and 12 characters. */
  id: string;
  /** Onty's own id for this installation, as it was given. */
  ref: string;
  name: string;
  computerId: string;
  /** The folder with its key and certificate, ~/.asyx/services/<id>. The key never leaves this computer. */
  dir: string;
  /** The ids of the agents that belong to it: those of this computer that belonged to no Onty before. Empty when there are none. */
  agents: string[];
}

/**
 * Gives Onty its own identity at Asyx. `ref` is Onty's own id for its installation: the same ref on this computer gives the same
 * identity again and writes nothing new. Without `name` it takes the computer's name. Refusals are thrown as AsyxAgentError.
 */
export function createService(options: CallOptions & { ref: string; name?: string }): Promise<CreatedService>;

export interface ListedService {
  id: string;
  ref: string;
  /** null while it is not finished and no name was given. */
  name: string | null;
  /** made: its key and certificate are here. not_finished: its creation did not end; create it again with the same ref. */
  state: 'made' | 'not_finished';
  computerId: string;
  dir: string;
}

/** The Onty identities kept on this computer, read from its files. Nothing is asked. */
export function listServices(options?: { home?: string }): Promise<ListedService[]>;

/**
 * Asks Asyx one question as Onty, with Onty's own certificate: connects, asks, takes the answer and leaves. No connection stays
 * open. Two calls for one Onty in this process wait for each other, because an Onty has a single connection; ask from one
 * process at a time. Gives Asyx's answer; a refusal is thrown as AsyxAgentError.
 */
export function askAsService(options: CallOptions & {
  /** The Onty's id, one of listServices. */
  id: string;
  /** Asyx's name of the command: small letters and underscores. */
  command: string;
  message?: Record<string, unknown>;
}): Promise<Record<string, unknown>>;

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
