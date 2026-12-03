// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Read-only lockfile sync checks for the three supported package managers.
 * Every command is a dry run / metadata query — nothing installs, upgrades,
 * or writes a lockfile. Subprocesses are bounded by the caller's SpawnFn
 * (boundedSpawn in the CLI, the doctor check pool in the doctor check).
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SpawnFn, SpawnResult } from "../doctor/check/spawn";

export type LockPm = "bun" | "uv" | "cargo";

/** Manifest presence is the single PM detection signal, shared with doctor. */
export const LOCK_MANIFESTS: Record<LockPm, string> = {
  bun: "package.json",
  uv: "pyproject.toml",
  cargo: "Cargo.toml",
};

const PM_ORDER: readonly LockPm[] = ["bun", "uv", "cargo"];

/** First manifest found in the repo (bun wins when several coexist). */
export function detectLockPm(root: string): LockPm | null {
  for (const pm of PM_ORDER) {
    if (existsSync(join(root, LOCK_MANIFESTS[pm]))) return pm;
  }
  return null;
}

/** The read-only verification command for each package manager. */
export function lockCommand(pm: LockPm): string[] {
  switch (pm) {
    case "bun":
      return ["bun", "install", "--frozen-lockfile", "--dry-run"];
    case "uv":
      return ["uv", "lock", "--check", "--offline"];
    case "cargo":
      // `cargo metadata --locked` asserts Cargo.lock is current without
      // compiling into target/ — the read-only form of an offline build.
      return ["cargo", "metadata", "--locked", "--offline", "--no-deps", "--format-version", "1"];
  }
}

export interface LockCheckOptions {
  pm: LockPm;
  root: string;
  spawn: SpawnFn;
}

export interface LockCheckResult {
  pm: LockPm;
  ok: boolean;
  missing: boolean;
  timedOut: boolean;
  detail: string;
}

/** Run the PM's lock check and normalize its outcome. */
export async function checkLock(opts: LockCheckOptions): Promise<LockCheckResult> {
  const cmd = lockCommand(opts.pm);
  let result: SpawnResult;
  try {
    result = await opts.spawn(cmd, opts.root);
  } catch (error) {
    return {
      pm: opts.pm,
      ok: false,
      missing: true,
      timedOut: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  const detail = (result.stderr.trim().length > 0 ? result.stderr : result.stdout).trim().slice(
    0,
    500,
  );
  if (result.timedOut !== undefined) {
    return { pm: opts.pm, ok: false, missing: false, timedOut: true, detail: result.timedOut };
  }
  const missing = result.exitCode === 127
    || /not found|No such file|command not found/i.test(detail);
  return {
    pm: opts.pm,
    ok: result.exitCode === 0 && !missing,
    missing,
    timedOut: false,
    detail,
  };
}
