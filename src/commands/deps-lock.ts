// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt deps lock --check` — read-only lockfile verification. Kept out of
 * the deps shell so the already-branchy family handler stays small.
 */

import { checkLock, detectLockPm, type LockPm } from "../deps/lock";
import { boundedSpawn, defaultSpawn } from "../doctor/check/spawn";
import { log, raw } from "../utils/output";

export async function runLockSub(opts: {
  pm: string;
  root: string;
  rest: string[];
}): Promise<void> {
  const { pm, root, rest } = opts;
  if (!rest.includes("--check")) {
    raw("usage: giwt deps lock --check [--pm bun|uv|cargo|auto]");
    return;
  }
  const selected: LockPm | null = pm === "auto"
    ? detectLockPm(root)
    : (pm === "bun" || pm === "uv" || pm === "cargo" ? pm : null);
  if (selected === null) {
    log("warn", "no package.json/pyproject.toml/Cargo.toml found — nothing to verify");
    return;
  }
  const result = await checkLock({
    pm: selected,
    root,
    spawn: boundedSpawn(defaultSpawn, 30_000),
  });
  if (result.missing) {
    log("warn", `${selected} lock tool not available; skipping (${result.detail})`);
    return;
  }
  if (result.timedOut) {
    log("error", `${selected} lock check timed out: ${result.detail}`);
    process.exitCode = 1;
    return;
  }
  if (result.ok) {
    raw(`${selected}: lockfile in sync`);
    return;
  }
  raw(`${selected}: lockfile out of sync${result.detail.length > 0 ? `\n${result.detail}` : ""}`);
  process.exitCode = 1;
}
