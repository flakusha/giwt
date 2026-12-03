// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Last-commit age for the `giwt list` machine dashboard. Pure git reads —
 * a missing ref yields null, never a fabricated zero.
 */

import { gitSyncQuiet } from "../utils/git";

const DAY_MS = 86_400_000;
const UNITS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: DAY_MS,
};

/** Parse `<n><s|m|h|d>` into ms; throw on anything else. */
export function parseStaleAfter(text: string): number {
  const match = /^(\d+)([smhd])$/.exec(text);
  const n = match === null ? Number.NaN : Number(match[1]);
  const unit = match === null ? undefined : match[2];
  const factor = unit === undefined ? undefined : UNITS[unit];
  if (!Number.isSafeInteger(n) || factor === undefined) {
    throw new Error(`--stale-after wants <n><s|m|h|d> (got '${text}')`);
  }
  return n * factor;
}

export interface CommitAge {
  lastCommitAt: string | null;
  ageDays: number | null;
  /** Exact age in ms, for the --stale-after comparison (not emitted). */
  ageMs: number | null;
}

/** Age of a branch's HEAD commit, or nulls when the ref cannot be read. */
export function commitAge(opts: {
  repoRoot: string;
  branch: string;
  now?: number;
}): CommitAge {
  const { repoRoot, branch } = opts;
  if (branch === "") return { lastCommitAt: null, ageDays: null, ageMs: null };
  const value = gitSyncQuiet(repoRoot, "log", "-1", "--format=%cI", branch).trim();
  const ms = Date.parse(value);
  if (!/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(ms)) {
    return { lastCommitAt: null, ageDays: null, ageMs: null };
  }
  const ageMs = Math.max(0, (opts.now ?? Date.now()) - ms);
  return {
    lastCommitAt: new Date(ms).toISOString(),
    ageDays: Math.floor(ageMs / DAY_MS),
    ageMs,
  };
}
