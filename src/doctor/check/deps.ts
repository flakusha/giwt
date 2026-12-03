// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `deps` doctor check — warn-only dependency hygiene. Gated by manifest
 * presence; reuses the same read-only lockfile check as `giwt deps lock
 * --check`. A stale lockfile is a warning finding, never an error, so it
 * cannot fail `doctor check` (warnings alone never affect the exit code).
 */

import { checkLock, detectLockPm, LOCK_MANIFESTS } from "../../deps/lock";
import type { SpawnFn } from "./spawn.ts";
import { capFindings, type CheckFinding, type CheckResult } from "./types.ts";

export async function runDepsCheck(root: string, spawn: SpawnFn): Promise<CheckResult> {
  const pm = detectLockPm(root);
  if (pm === null) {
    return {
      id: "deps",
      tool: "deps lock --check",
      ok: true,
      skipped: "no dependency manifest found",
      findings: [],
    };
  }
  const result = await checkLock({ pm, root, spawn });
  const findings: CheckFinding[] = [];
  const notes: string[] = [];
  if (result.missing) {
    notes.push(`${pm} lock tool unavailable — skipped`);
  } else if (result.timedOut) {
    notes.push(result.detail);
  } else if (!result.ok) {
    findings.push({
      file: LOCK_MANIFESTS[pm],
      line: 0,
      rule: `deps-lock-${pm}`,
      message: `lockfile out of sync: ${result.detail}`,
      severity: "warning",
      kind: "task",
    });
  } else {
    notes.push(`${pm}: lockfile in sync`);
  }
  return {
    id: "deps",
    tool: "deps lock --check",
    ok: true,
    findings: capFindings(findings).findings,
    ...(notes.length > 0 ? { notes } : {}),
  };
}
