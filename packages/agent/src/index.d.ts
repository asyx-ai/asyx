import type { Transport } from '@asyx/mqtt-core';

/**
 * Why a call was refused:
 * - `not_set_up`: run `asyx setup` on this computer (or again, when some of its files are missing)
 * - `not_approved`: the computer is no longer on the account
 * - `agents_off`: Agents are off for this computer
 * - `no_plan`: agents are not enabled for the account (no plan that includes agents); `message` is Asyx's sentence
 * - `limit_reached`: the plan's number of agents, or of Onty identities, is in use; with the reason `too_many_apps`, the account has, or made
 *   in the last hour, as many apps of its own that accept agents as Asyx allows
 * - `app_needed`: only from an older Asyx: more than one Onty is on this computer; name the one the agent belongs to (`ontys` lists them)
 * - `app_not_here`: that app is not on this computer
 * - `ref_on_other_computer`: the app with this ref has its identity on another computer of the account (`computerId`, `computerName`)
 * - `key_missing`: the key of the app, or of the agent, is missing on this computer; rekeyAgent or rekeyApp gives it a new one
 * - `key_here`: from rekeyAgent and rekeyApp: the key is on this computer, so it is renewed instead
 * - `app_stopped`: Asyx does not accept the app's certificate now (Agents off, or the computer or the app was removed)
 * - `agent_not_here`: that agent is not on this computer, or files of it are missing
 * - `bad_slug`, `slug_taken`: the slug has another form than a slug has, or another agent of the account has it
 * - `agent_stopped`: Asyx does not accept the agent's certificate now (paused or removed, its app removed, Agents off, or the computer was removed)
 * - `ticket_refused`: checkSignInTicket does not accept the ticket; `message` says why
 * - `token_refused`: checkAgentToken does not accept the token; `message` says why
 * - `keys_unreachable`: Asyx's public keys cannot be read now, so the ticket or token was not checked; try again in a moment
 * - `app_unreachable`: from visitApp: the app cannot be reached, or did not answer in time
 * - `no_card`: from visitApp: the address shows no card of an app that accepts agents, so no token was asked for
 * - `other_address`: from visitApp: the card names another address than the one called, so no token was asked for
 * - `version_too_old`: Asyx does not know this request; update
 * - `unreachable`: Asyx cannot be reached or did not answer in time
 * - `bad_answer`: the answer does not fit the request; try again
 * - `folder_busy`: another asyx command is writing in ~/.asyx, or renewing the same certificate; try again
 * - `agents_not_moved`: from removeApp: Asyx removed the app, but the files of an agent of it could not be moved here; call it again
 * - `refused`: any other refusal; `reason` and `message` are Asyx's own
 * - `key_try_again`: this computer's chip (a Mac's or a Windows computer's), which keeps the computer's key, does not answer now; try again
 * - `key_run_setup`: the computer's key does not work on this computer; run asyx setup
 * - `key_reinstall_asyx`: the asyx key helper is missing, does not start or is too old; install asyx again
 * - `chip_not_available`: from createApp, renewApp and rekeyApp: the app's key is to be in the computer's chip, and it cannot be there now (no
 *   chip or no key helper, the chip fails, or ASYX_KEYS=file). Nothing was changed; `key: 'file'` gives it a key in a file
 * - `app_other_kind`: from createApp: this ref belongs to an app of the other kind, Onty's or one's own; use another ref. Nothing was changed
 * - `key_in_other_place`: from createApp: this ref has an app here (`appId`) whose key is in the other place; renewApp with `key` moves it
 * - `module_too_old`: the app's key is kept in a newer form than this program can read: upgrade the program. Nothing was asked or written
 */
export type AsyxAgentErrorCode =
  | 'not_set_up' | 'not_approved' | 'agents_off' | 'no_plan' | 'limit_reached'
  | 'app_needed' | 'app_not_here' | 'ref_on_other_computer' | 'key_missing' | 'key_here' | 'app_stopped'
  | 'agent_not_here' | 'agent_stopped' | 'bad_slug' | 'slug_taken'
  | 'ticket_refused' | 'token_refused' | 'keys_unreachable' | 'app_unreachable' | 'no_card' | 'other_address'
  | 'version_too_old' | 'unreachable' | 'bad_answer' | 'folder_busy' | 'agents_not_moved' | 'refused'
  | 'key_try_again' | 'key_run_setup' | 'key_reinstall_asyx'
  | 'chip_not_available' | 'key_in_other_place' | 'module_too_old' | 'app_other_kind';

/**
 * Where an app's key is kept, as its developer chooses: `'file'`, or `'chip'` for the Mac's Secure Enclave or the TPM of a Windows computer, through the asyx key helper.
 * Who says nothing gets a file. A program that uses an app whose key is in the chip needs @asyx/agent 0.8.0 or later, or the Go module
 * v0.5.0 or later; asyx cannot check the program.
 */
export type AppKeyPlace = 'file' | 'chip';

/** The fixed kind of a refused ticket or token. A program compares this; the sentence is for people. */
export type AsyxAgentKind =
  | 'not_a_ticket' | 'not_a_token' | 'key_not_published' | 'signature_wrong' | 'issuer_wrong'
  | 'not_for_a_person' | 'not_for_an_agent' | 'other_onty' | 'other_account' | 'other_sign_in'
  | 'other_address' | 'address_not_named' | 'address_missing'
  | 'life_wrong' | 'from_the_future' | 'ended' | 'person_incomplete';

export class AsyxAgentError extends Error {
  readonly name: 'AsyxAgentError';
  readonly code: AsyxAgentErrorCode;
  /** Asyx's own fixed code for the refusal, exactly as it came, when Asyx answered. */
  readonly reason?: string;
  /** Asyx's own code exactly as it came, when Asyx answered: `plan_refused` with `reason` beside it, `not_confirmed`, and every other. */
  readonly asyxCode?: string;
  /** With `not_confirmed`: the approval page's link and the code to enter there, for the person to see. Nothing waits for them. */
  readonly link?: string;
  readonly approvalCode?: string;
  /** Present only with `ticket_refused` and `token_refused`; every other code has no kind. */
  readonly kind?: AsyxAgentKind;
  /** Asyx's kind of plan that is missing, as it came (`onty`), with `no_plan` or `no_onty_plan`; `kind` is taken by refused tickets. */
  readonly planKind?: string;
  readonly limit?: number;
  readonly plan?: string;
  /** With `key_missing`: the app that Asyx has for this ref. */
  readonly appId?: string;
  /** With `key_missing` from getToken: the agent. */
  readonly agentId?: string;
  /** With `app_needed`, the apps of this computer that accept agents; with a full plan, those that hold its places. */
  readonly ontys?: ReadonlyArray<{ appId: string; name: string; computerId?: string; computer?: string }>;
  /** With `ref_on_other_computer`: the computer that has the identity. */
  readonly computerId?: string;
  readonly computerName?: string;
}

export interface CallOptions {
  /** The user's home folder, which holds .asyx. Default: this user's. */
  home?: string;
  /** The whole call ends within this time. Default: 90 seconds for createAgent, createApp and the calls that renew or rekey, 30 for the lists, 60 for the others. */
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
  /** Its permanent name, made by Asyx: 26 characters, unique across Asyx, never changed. */
  name: string;
  /** Its owner's slug, unique in the account; null when it has none. */
  slug: string | null;
  /** The computer that created it. */
  computerId: string;
  /** The folder with its key and certificate, ~/.asyx/agents/<id>. The key never leaves this computer. */
  dir: string;
  /** The app it belongs to, when there is one. */
  appId?: string;
  /**
   * For an independent agent, one made for no app: which of its plan's agents it is (`number`), how many the plan keeps (`of`) and the plan's
   * name. Not there for an agent of an app, and when Asyx did not say it.
   */
  place?: { number: number; of: number | 'unlimited'; plan: string };
  /** True when Asyx gave back the agent it had made already for this request. */
  repeated: boolean;
}

/**
 * Creates an agent on the account of this computer. Refusals are thrown as AsyxAgentError. After `unreachable`, call it
 * again with the same slug (or again with none): it sends the same request and does not make a second agent.
 *
 * Asyx names the agent. `slug` is the owner's own short name for it, optional: 2 to 32 small letters, digits and hyphens, starting with a
 * letter and not with `asyx-`. It is refused with `bad_slug` or, when another agent of the account has it, `slug_taken`.
 *
 * `app` is the id of the app the agent belongs to, one on this computer that accepts agents. Without it the agent belongs to no app,
 * whatever is on the computer. The app is given when the agent is made, and the agent keeps it.
 *
 * `requestId` (1 to 80 of letters, digits, `.` `:` `-` `_`) is made by the caller once and given on every retry of one create:
 * the same request id gives the same agent, with `repeated` true; a new one after a finished create makes a second agent.
 */
export function createAgent(options?: CallOptions & { slug?: string; app?: string; requestId?: string }): Promise<CreatedAgent>;

export interface CreatedApp {
  /** The app's id at Asyx, app_ and 12 characters. */
  id: string;
  /** The program's own id for this installation, as it was given. */
  ref: string;
  name: string;
  computerId: string;
  /** The folder with its key and certificate, ~/.asyx/apps/<id>. The key never leaves this computer. */
  dir: string;
  /** True for an app of your own, made with `own: true`; left out on an app of Onty. */
  own?: true;
  /** The ids of the agents that belong to it: those created with its id. Empty for a new app, and always for an app of your own. */
  agents: string[];
  /** True when the same ref gave back the app made already. */
  repeated: boolean;
}

/**
 * Makes an app that accepts agents, as asyx app create --accepts-agents does. `ref` is the program's own id for its installation:
 * the same ref on this computer gives the same app again and writes nothing new. Without `name` it takes the computer's name.
 * `acceptsAgents` must be true. Refusals are thrown as AsyxAgentError.
 *
 * `key` says where the app's key is kept; without it, in a file, on every computer. With `'chip'` the key is made in the chip before Asyx is
 * asked: when it cannot be, the call is refused with `chip_not_available`, and no app is made. The choice is kept with the app. Called again
 * for the same ref it moves no key: another `key` than the app's is refused with `key_in_other_place`.
 *
 * `own: true` makes an app of your own that accepts agents, without Onty. It needs a `name`, the plan Agents & Apps and Agents on for this
 * computer, and no approval of Onty. No agent belongs to it, and Asyx's sign-in for Onty is not for it. Without `own` the app is Onty's. What an
 * app is never changes: the same `ref` for the other kind is refused with `app_other_kind`.
 */
export function createApp(options: CallOptions & { ref: string; name?: string; acceptsAgents: true; key?: AppKeyPlace }): Promise<CreatedApp>;
export function createApp(options: CallOptions & { ref: string; name: string; acceptsAgents: true; own: true } & Partial<Record<'key', AppKeyPlace>>): Promise<CreatedApp>;

export interface RemovedApp {
  id: string;
  name: string | null;
  /** True for an app of your own: it was removed alone, as no agent belongs to it. */
  own?: true;
  state: 'removed';
  /** How many of its agents were removed with it, when Asyx said. */
  agentsRemoved?: number;
  /** The folder that was removed. */
  dir: string;
}

/**
 * Gives an app that accepts agents back to Asyx from its own computer, as asyx app remove does: Asyx marks it removed, stops its
 * certificate and its agents', and frees its ref; then its folder here is removed, and the folders of its agents on this computer
 * move to ~/.asyx/old/agents/<agentId>/, each with `removed.json`, which says `app_removed` and when. listAgents no longer gives those
 * agents, and getToken, renewAgent and rekeyAgent refuse them with the reason `app_removed` without asking Asyx. After `unreachable`
 * every folder stays; call it again, as after `agents_not_moved`. An agent that an earlier Asyx gave to an app after
 * creating it has no app in its file here, so its folder stays until Asyx answers one of those three calls with that reason.
 */
export function removeApp(appId: string, options?: Pick<CallOptions, 'home' | 'timeoutMs' | 'transport'>): Promise<RemovedApp>;

/** When a certificate starts and ends (ISO 8601), read from the file on this computer; both null when there is none that can be read. */
export interface CertificateDates {
  notBefore: string | null;
  notAfter: string | null;
}

export interface ListedAgent extends CertificateDates {
  id: string;
  /** null while it is not finished. */
  name: string | null;
  /** Its owner's slug as last kept here; null when it has none. */
  slug: string | null;
  /** made: its key and certificate are here. not_finished: its creation did not end; create it again with the same slug, or again with none. */
  state: 'made' | 'not_finished';
  computerId: string;
  dir: string;
  /** The app it belonged to when it was created, when there was one. */
  appId?: string;
}

/** What a list takes: Asyx is asked only when a renewal was interrupted, to end it. */
export type ListOptions = Pick<CallOptions, 'home' | 'timeoutMs' | 'transport'>;

/** The agents kept on this computer, read from its files, without those moved to ~/.asyx/old/agents/ as removed. A slug changed in the console since is not in them: currentAgents asks Asyx. */
export function listAgents(options?: ListOptions): Promise<ListedAgent[]>;

/**
 * The same agents with the name and slug that Asyx has for them now, and `removed` on one its owner removed, whose slug may be another
 * agent's by now. When Asyx does not give them, `stale` is true, on each agent too, and the
 * values are those kept on this computer, which may be old.
 */
export function currentAgents(options?: ListOptions): Promise<{ agents: Array<ListedAgent & { removed?: true; stale?: true }>; stale: boolean }>;

/**
 * The id of the agent of this computer that has this slug or name, as Asyx has them now; an id is given back as it is. When Asyx cannot be
 * asked, the values kept on this computer are looked at, and `stale` is true. A refusal of Asyx is thrown. Refused with `agent_not_here` when no agent has it.
 */
export function findAgent(idOrSlugOrName: string, options?: ListOptions): Promise<{ id: string; stale: boolean }>;

/**
 * Gives an agent of this computer another slug, or none with `slug: null`. This computer asks, with its own certificate; the name never
 * changes. Refused with `bad_slug` or `slug_taken`.
 */
export function renameAgent(agentId: string, options: CallOptions & { slug: string | null }): Promise<{ id: string; name: string; slug: string | null }>;

export interface ListedApp {
  id: string;
  ref: string;
  /** null while it is not finished and no name was given. */
  name: string | null;
  /** made: its key and certificate are here. not_finished: its creation did not end; create it again with the same ref. */
  state: 'made' | 'not_finished';
  computerId: string;
  dir: string;
  /** Always false here: an app that accepts agents has no address. */
  hasAddress: false;
  acceptsAgents: true;
  /** True for an app of your own; left out on an app of Onty. */
  own?: true;
}

/** The apps that accept agents kept on this computer, read from their files. */
export function listApps(options?: ListOptions): Promise<ListedApp[]>;

/** The dates of the certificate of one agent or app kept on this computer, read from its file. */
export function certificateDates(id: string, options?: { home?: string }): CertificateDates;

export interface RenewedCertificate {
  id: string;
  /** The folder with the new key and certificate. */
  dir: string;
  notBefore: string;
  notAfter: string;
}

/**
 * Gives an agent a new key and certificate, under the same id. The key is made on this computer: on a Mac in its Secure Enclave, on Windows in its TPM, through
 * the asyx key helper when it can (an agent whose key was in a file moves there; its old key file goes to ~/.asyx/old/agent-keys/), else
 * in a file. With ASYX_KEYS=file every key is in a file and the helper is not started. The new certificate is used at once, in
 * this call, and that ends the one before it. A refusal is thrown as AsyxAgentError and leaves the agent's key and certificate as they
 * were; only `agent_removed` and `app_removed` move the agent's folder, as getToken says. Nothing renews by itself. When a call was interrupted, the next call of this package ends what it left.
 */
export function renewAgent(agentId: string, options?: CallOptions): Promise<RenewedCertificate>;
/**
 * The same for an app that accepts agents, its new key in the place its developer chose for it; for an app with no choice, the place its key
 * is in now. `key` names another place, or the same: the new key is made there and the choice is kept. The app's id, ref, name, agents and
 * return address stay the same, and a program that runs uses the new key at its next call. The key before it works until Asyx has the new one
 * as the current one; an old key file then goes to ~/.asyx/old/app-keys/. When the call fails, the app has a key that works, in
 * the place where it was; only when the answer to the new key's first use is lost may it be the new one. An exchange that was interrupted
 * is ended by the next call of this package. Refused with `chip_not_available` before anything is asked or changed.
 */
export function renewApp(appId: string, options?: CallOptions & { key?: AppKeyPlace }): Promise<RenewedCertificate>;

/**
 * Gives an agent whose key is missing on this computer a new key and certificate, under the same id. This computer asks, with its own
 * certificate: it is the one the agent was created on. The certificate before it ends at once. Refused with `key_here` when the key is
 * not missing. After `unreachable`, call it again.
 */
export function rekeyAgent(agentId: string, options?: CallOptions): Promise<RenewedCertificate>;
/**
 * The same for an app that accepts agents, its new key in the place its developer chose for it, or in the one `key` names, which is then the
 * choice kept. Its agents still belong to it. On a Mac where its key in the chip does not work (restored or moved from another Mac) it is
 * refused with `key_run_setup`: asyx setup gives it its new key. There, and when the chip is not available, `key: 'file'` gives it one in a
 * file. Refused with `chip_not_available` when the key is to be in the chip and cannot be.
 */
export function rekeyApp(appId: string, options?: CallOptions & { key?: AppKeyPlace }): Promise<RenewedCertificate>;

/**
 * For asyx setup on a Mac whose keys do not work (restored or moved to another Mac): gives each agent of this computer whose key does
 * not work here, a key in the computer's chip that the key helper says does not work, or no key at all, a new key and certificate under the
 * same id, as rekeyAgent does, with no approval of its own. Its key in the chip is moved to ~/.asyx/old/agent-keys/<agentId>/ first,
 * never deleted. Agents whose keys work are left as they are. One entry per agent it gave a new key, or the error it met for it.
 */
export function newKeysForAgents(options?: CallOptions): Promise<Array<RenewedCertificate | { id: string; dir: string; error: { code: string; message: string } }>>;
/**
 * The same for asyx setup and this computer's apps that accept agents, each new key in the place its developer chose; a key in the chip that
 * does not work is moved to ~/.asyx/old/app-keys/<appId>/ when the new one is there. A key that works stays where it is. An app whose key is
 * to be in the chip gets none while the chip is not available: its entry has the error `chip_not_available`, and rekeyApp with
 * `key: 'file'` gives it one in a file.
 */
export function newKeysForApps(options?: CallOptions):Promise<Array<RenewedCertificate | { id: string; dir: string; error: { code: string; message: string } }>>;

/**
 * Asks Asyx one question as an app, with the app's own certificate: connects, asks, takes the answer and leaves. No connection stays
 * open. Two calls for one app in this process wait for each other, because an app has a single connection; ask from one
 * process at a time. Gives Asyx's answer; a refusal is thrown as AsyxAgentError.
 */
export function askAsApp(options: CallOptions & {
  /** The id of the app, one of listApps. */
  id: string;
  /** Asyx's name of the command: small letters and underscores. */
  command: string;
  message?: Record<string, unknown>;
}): Promise<Record<string, unknown>>;

/** Asyx's fixed codes for a sign-in it does not start or a code it does not exchange, in the `reason` of the error. */
export type SignInRefusal =
  | 'bad_request_value' | 'too_many_sign_ins' | 'code_not_valid' | 'not_onty'
  | 'identity_refused' | 'bad_request' | 'onty_removed' | 'create_in_progress' | 'no_onty_plan' | 'no_plan' | 'agents_off' | 'not_an_active_computer'
  | 'internal_error';

export interface StartedSignIn {
  appId: string;
  /**
   * The id of the Asyx account this Onty belongs to, the same for the Onty's whole life. Missing when Asyx did not send it, and a
   * ticket cannot be checked then.
   */
  account?: string;
  /** Until when the person can sign in, as Asyx gave it (ISO 8601). */
  expiresAt: string;
  /**
   * The page at asyx.ai to send the browser to. Add `state` to it first, Onty's own random value for this browser (22 to 128
   * letters, digits, - or _): the page gives it back with the code, and takes no address without it.
   */
  signInAddress: string;
}

/**
 * Starts a sign-in to Onty, over Onty's own connection. `requestValue` is a random value that Onty makes for this one sign-in and
 * keeps: 22 to 128 letters, digits, - or _. A refusal is thrown as AsyxAgentError: `reason` is Asyx's fixed code (SignInRefusal)
 * and `message` Asyx's words.
 */
export function startSignIn(appId: string, options: CallOptions & { requestValue: string }): Promise<StartedSignIn>;

export interface SignInTicket {
  appId: string;
  /** A secret: it says who signed in. Check it with checkSignInTicket at once. */
  ticket: string;
  /** When the ticket ends, as Asyx gave it (ISO 8601). */
  expiresAt: string;
}

/**
 * Exchanges the code that the browser brought back for a ticket, over Onty's own connection. A code works once. A refusal is
 * thrown as AsyxAgentError: `reason` is Asyx's fixed code (SignInRefusal; `code_not_valid` for every code that does not work) and
 * `message` Asyx's words. After `unreachable` start the sign-in again: the code may be used up.
 *
 * A ticket counts only as the answer of this call, never when a browser or a command brings it.
 */
export function exchangeSignInCode(appId: string, code: string, options?: CallOptions): Promise<SignInTicket>;

/** A public key as Asyx publishes it (JWK). */
export interface PublicKey { kty?: string; kid?: string; [field: string]: unknown }

export interface SignedInPerson {
  /** The person's id at Asyx. */
  id: string;
  email: string;
  /** The Asyx account this Onty belongs to. */
  account: string;
  how: 'passkey' | 'email';
  /** When the person signed in at asyx.ai (ISO 8601). It can be earlier than this sign-in to Onty. */
  signedInAt: string;
}

/**
 * Checks a ticket in full: signed by Asyx, for a person, for this Onty, its account and this one sign-in, and not ended. Gives who
 * signed in, or throws an AsyxAgentError: `ticket_refused`, or `keys_unreachable` when the public keys cannot be read now. The keys
 * are read from agents.asyx.ai, kept in memory for an hour, and read again, at most once in ten seconds, when a ticket names a key
 * that is not among them. This computer's clock may be 30 seconds off.
 *
 * It cannot know whether a request value was used before: Onty forgets the value, in one step, with the first ticket it accepts
 * for it, and takes no second one.
 */
export function checkSignInTicket(ticket: string, expected: {
  appId: string;
  /** The id of the Asyx account this Onty belongs to: the `account` of its agents' tokens. */
  account: string;
  /** The value this Onty gave to startSignIn for this sign-in. */
  requestValue: string;
  /** Only in tests: the `ticketKeys` of the stand-in, in place of Asyx's published keys. */
  keys?: ReadonlyArray<PublicKey>;
}): Promise<SignedInPerson>;

/** Asyx's fixed codes for a token it does not give, in the `reason` of the error. A code added later comes as it is. */
export type AgentTokenRefusal =
  | 'no_onty_plan' | 'no_plan' | 'agents_off' | 'not_an_active_computer' | 'agent_paused' | 'agent_removed' | 'no_onty' | 'app_removed'
  | 'create_in_progress' | 'identity_refused' | 'internal_error'
  // from visitApp alone
  | 'bad_app' | 'bad_door' | 'app_not_found' | 'app_not_active' | 'app_takes_no_visits' | 'too_many_visits';

export interface AgentToken {
  agentId: string;
  /** The app the token is for, the one the agent belongs to. */
  appId: string;
  /** A secret: whoever has it is this agent to that app until it ends. */
  token: string;
  /** When the token ends, as Asyx gave it (ISO 8601). */
  expiresAt: string;
  /** From when getToken asks for a new one, as Asyx gave it (ISO 8601). */
  renewAt: string;
  /** The agent's permanent name and its owner's slug (null when unset), as Asyx had them when it gave this token. Left out by an Asyx that says neither. */
  name?: string;
  slug?: string | null;
  /** Whether Asyx took the usage that went out with this request. Left out when none went out, as with a token still held. */
  usage?: 'taken' | 'refused';
}

/** The sizes of Onty's projects, without a name or an id: whole MB, from 0 to 1,000,000,000. */
export interface OntyUsage {
  format: 1;
  /** One size for each project, at most 1,000. */
  projects: readonly number[];
  /** The whole database. */
  database: number;
}

export interface GetTokenOptions extends CallOptions {
  /** Sent inside the request for a token, only when one goes out. Any other shape is a TypeError that names the field, and nothing is sent. */
  usage?: OntyUsage;
}

/**
 * The agent's token for the app it belongs to. It is held in the memory of this process and given again until its `renewAt`; then Asyx is
 * asked for a new one: this connects with the agent's own certificate, asks, takes the answer and leaves. When Asyx cannot be
 * reached, the held token is given until it ends. Calls for one agent at the same time share one request, made with the options
 * of the first (its `usage` too), and its outcome; each keeps its own `timeoutMs`. An agent has a single connection, so ask from one
 * process at a time. A `usage` that Asyx refuses never refuses the token.
 *
 * A refusal is thrown as AsyxAgentError: `reason` is Asyx's fixed code (AgentTokenRefusal) and `message` Asyx's words. An agent
 * whose certificate Asyx has already stopped cannot ask, so there is no `reason` then and `code` is `agent_stopped`.
 *
 * When Asyx answers `agent_removed` or `app_removed`, here or to renewAgent or rekeyAgent, the agent's folder moves to
 * ~/.asyx/old/agents/<agentId>/, with the reason and the time in `removed.json`. Each later getToken, renewAgent or
 * rekeyAgent for that agent is refused with the same reason at once, without asking Asyx. Nothing is deleted.
 */
export function getToken(agentId: string, options?: GetTokenOptions): Promise<AgentToken>;

export interface VisitOptions extends CallOptions {
  /** Default: GET. */
  method?: string;
  /** Headers of the request, without `authorization`, `host`, `content-length` and `transfer-encoding`, which visitApp sets itself. */
  headers?: Record<string, string | string[]>;
  body?: string | Uint8Array;
}

export interface VisitAnswer {
  status: number;
  headers: import('node:http').IncomingHttpHeaders;
  /** What the app answered, to read as a stream. */
  body: import('node:stream').Readable;
}

/**
 * An agent visits an app that accepts agents, its owner's or anybody else's. This reads the app's card at the address, asks Asyx for
 * a token for that app and that address, and sends the request with it. The app decides whether to let the agent in: its answer is given
 * whatever its status is.
 *
 * `url` is an https address, or an http one on this computer (`localhost`, a name under it, `127.0.0.1`, `[::1]`); any other is a
 * TypeError, and so is a method or a header that HTTP does not take. When the card names another address, the call stops with `other_address` and asks for no token. No redirect is followed. The
 * token is held in memory until Asyx says to ask again, about four minutes, and is in no file, log, error or answer. An app that answers
 * 401 gets a new one at the next visit. `timeoutMs` ends when the head of the app's answer is there.
 */
export function visitApp(agentId: string, url: string | URL, options?: VisitOptions): Promise<VisitAnswer>;

/**
 * The card by which agents find an app: answer a GET of `path` at the app's address with `headers` and `body`. `address` is the app's own,
 * as agents call it; the card has it in its one form, without a path. Another value is a TypeError.
 */
export function appCard(app: { appId: string; address: string }): { path: '/.well-known/asyx-app'; headers: { 'content-type': string }; body: string };

/** Who the agent is that brought a token. */
export interface VisitingAgent {
  agentId: string;
  /** The app the token is for: yours. */
  appId: string;
  /** The Asyx account the agent belongs to. */
  account: string;
  computerId: string;
  /** The agent's permanent name. */
  name?: string;
  /** The id of the app the agent belongs to, when it has one. */
  home?: string;
  /** The short name its owner gave it, only when the agent is of your own account. */
  slug?: string;
  /** Whether the agent and your app are of the same Asyx account. */
  sameAccount: boolean;
}

/**
 * Checks the token that an agent brought (`authorization: Bearer <token>`): signed by Asyx, for an agent, for your app, at your address, and
 * not ended. It says who the agent is and lets nobody in: whom you let in is yours to decide.
 *
 * `address` is your app's own address, the one on its card; take it from your settings and never from the request. An app that names none takes only
 * tokens without an address, those of its own agents; one that names it takes only tokens for it. Throws `token_refused` with a `kind`, or `keys_unreachable`.
 */
export function checkAgentToken(token: string, app: {
  appId: string;
  address?: string;
  /** Only in tests: the `ticketKeys` of the stand-in, in place of Asyx's published keys. */
  keys?: ReadonlyArray<PublicKey>;
}): Promise<VisitingAgent>;

export type Known = 'yes' | 'no' | 'unknown';

export interface ComputerStatus {
  /** asyx setup was finished here: the computer's certificate and key are in ~/.asyx/certs/<id>/. */
  setUp: boolean;
  computerId: string | null;
  /** Only when set up: where the computer's key is kept, in this computer's chip (`enclave`) or in a file. */
  key_storage?: 'enclave' | 'file';
  approved: Known;
  /** Agents is on for this computer. */
  agents: Known;
  /** The account has the Onty plan (the plan that includes agents). Earlier Asyx versions could not say it while Agents is off. */
  ontyPlan: Known;
  /** Only when ontyPlan is 'no': Asyx's sentence for the person, as it came (where to get the plan). */
  ontyPlanMessage?: string;
  /** Only when Asyx sent it: the plan includes Onty, its place is free and this computer has none; the words to show. */
  ontyHint?: string;
  error: { code: AsyxAgentErrorCode; message: string } | null;
}

/** How this computer stands with Asyx. It asks nothing on a computer that is not set up. */
export function computerStatus(options?: CallOptions): Promise<ComputerStatus>;
