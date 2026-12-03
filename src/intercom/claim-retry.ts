// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Optional wait/retry for double claims. Default claim behavior stays
 * fail-loud; only `giwt intercom claim --wait <ms>` opts into the bounded
 * full-jitter loop (the fast-path backoff from utils/pid-lock, which the
 * finalize FIFO queue also uses). The kernel still arbitrates every
 * attempt via O_EXCL — this helper only decides when to try again.
 */

import { lockRetryDelayMs } from "../utils/pid-lock";

/** True for the O_EXCL double-claim error from claims.ts. */
export function isClaimConflict(error: unknown): boolean {
  return error instanceof Error && error.message.includes("already claimed");
}

export interface RetryOnConflictOptions<T> {
  attempt: () => T;
  /** Total retry budget in ms; 0 means fail on the first conflict. */
  waitMs: number;
  /** Notified once on the first conflict, before the first sleep. */
  onWait?: () => void;
  /** Test seams — production uses the shared jitter and Bun's sync sleep. */
  sleep?: (ms: number) => void;
  jitter?: () => number;
  now?: () => number;
}

/** Run `attempt`, retrying only claim conflicts until the budget expires. */
export function retryOnConflict<T>(opts: RetryOnConflictOptions<T>): T {
  const sleep = opts.sleep ?? Bun.sleepSync;
  const jitter = opts.jitter ?? lockRetryDelayMs;
  const now = opts.now ?? Date.now;
  const deadline = now() + opts.waitMs;
  let notified = false;
  for (;;) {
    try {
      return opts.attempt();
    } catch (error) {
      if (!isClaimConflict(error) || now() >= deadline) throw error;
      if (!notified) {
        notified = true;
        opts.onWait?.();
      }
      const remaining = Math.max(1, deadline - now());
      sleep(Math.min(jitter(), remaining));
    }
  }
}
