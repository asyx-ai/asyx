/** ~/.asyx of this user, or of the given home folder. */
export function asyxFolder(home?: string): string;

/**
 * Runs `write` while holding the one lock of ~/.asyx, shared with the asyx command, and returns its result.
 * `write` must be synchronous. Throws an error with code "folder_busy" when the lock stays taken.
 */
export function withFolderLock<T>(write: () => T, options?: { dir?: string; waitMs?: number }): T;

/** Writes a file whole or not at all; owner-only (0600) unless another mode is given. */
export function writeSafely(file: string, text: string | Uint8Array, options?: { mode?: number }): void;
