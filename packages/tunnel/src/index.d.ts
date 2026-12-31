// @asyx/tunnel
export interface Credentials { identityId: string; privateKeyPem: string; certificatePem: string; endpoint: string; caPem?: string }
export interface Logger { debug(...a: unknown[]): void; info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void }
export interface HttpOptions {
  /** The local port your app listens on. */
  port: number;
  /** Optional: assert the full domain name you expect (the app's own address). A different one throws HostnameNotAssignedError and no lease is granted. */
  hostname?: string;
  /** Take over the address's live HTTP tunnel (the old one is told and stops). */
  replace?: boolean;
  /** QuickPass security group: only its members can open the URL. */
  secgroup?: string;
}
export type TunnelEvent = 'state' | 'notice' | 'closed' | 'reopened' | 'reopen_refused';
export declare class Tunnel {
  readonly url: string;
  readonly hostname: string;
  readonly leaseId: string | null;
  on(event: TunnelEvent, fn: (e: any) => void): this;
  off(event: TunnelEvent, fn: (e: any) => void): this;
  /** Releases the lease at once and disconnects. */
  close(): Promise<void>;
}
export declare class Asyx {
  static connect(o: { credentials: Credentials; logger?: Logger }): Promise<Asyx>;
  static credentialsFromEnv(env?: Record<string, string | undefined>): Credentials;
  static credentialsFromDir(dir: string): Credentials;
  readonly credentials: Readonly<Credentials>;
  http(o: HttpOptions): Promise<Tunnel>;
}
export declare const VERSION: string;
export declare function credentialsFromEnv(env?: Record<string, string | undefined>): Credentials;
export declare function credentialsFromDir(dir: string): Credentials;
export declare function normalizeCredentials(c: Partial<Credentials> & { appId?: string }): Readonly<Credentials>;
export declare class AsyxError extends Error { readonly code: string; readonly details?: Record<string, unknown> }
export declare class SetupRequiredError extends AsyxError {}
export declare class HostnameNotAssignedError extends AsyxError {}
export declare class AddressInUseError extends AsyxError {}
export declare class CapExceededError extends AsyxError {}
export declare class RevokedError extends AsyxError {}
export declare class RefusedError extends AsyxError {}
/** A certificate was refused for its dates because this computer's clock is, or may be, wrong (code `computer_clock_wrong`). */
export declare class ClockError extends AsyxError {
  /** offsetMs: how far the clock is ahead of the server in ms (behind: negative), null when not known. certain: false when the certificate may really have ended. */
  readonly details: { offsetMs: number | null; certain: boolean };
}
export declare class CredentialsError extends AsyxError {}
export declare class ConnectionError extends AsyxError {}
export default Asyx;
