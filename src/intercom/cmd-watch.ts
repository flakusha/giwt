// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt intercom watch` argument parsing and stream rendering. Kept out of
 * the dispatcher so the family shell stays within the file-size budget.
 */

import { join } from "node:path";
import { log, raw } from "../utils/output";
import { EVENTS_FILE } from "./store";
import { runWatch } from "./watch";

/** Parse `--timeout <ms>` / `--timeout=<ms>`; reject anything else. */
export function parseWatchArgs(
  rest: string[],
  usageError: (message: string) => never,
): { timeoutMs?: number; } {
  let timeoutMs: number | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const value = arg.startsWith("--timeout=") ? arg.slice(10) : rest[++i];
      const parsed = value === undefined ? Number.NaN : Number(value);
      if (!Number.isInteger(parsed) || parsed < 0) {
        usageError("watch: --timeout must be an integer >= 0 (ms)");
      }
      timeoutMs = parsed;
    } else {
      usageError(`unknown watch flag '${arg}'`);
    }
  }
  return { ...(timeoutMs !== undefined ? { timeoutMs } : {}) };
}

/** Stream new claim/done events from one store until timeout or signal. */
export function streamStoreEvents(
  storeDir: string,
  timeoutMs: number | undefined,
): Promise<void> {
  log("info", `watching ${join(storeDir, EVENTS_FILE)} (Ctrl-C or --timeout to stop)`);
  return runWatch({
    storeDir,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    onEvent: (event) => {
      raw(
        `${event.ts} ${event.type} ${event.lane} ${event.actor}${
          event.body.length > 0 ? ` ${event.body}` : ""
        }`,
      );
    },
  });
}
