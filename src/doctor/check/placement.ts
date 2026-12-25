// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `placement` doctor check — read-only placement hazards shared with
 * `placement migrate` via placementHazards: treeDir inside a different
 * git repo, and cross-device (EXDEV) treeDir. All findings are warnings;
 * this check never fails the report for these hazards.
 */

import { resolve } from "node:path";
import { placementHazards } from "../../commands/placement-state.ts";
import { capFindings, type CheckFinding, type CheckResult } from "./types.ts";

export interface PlacementCheckOptions {
  repoRoot: string;
  treeDir?: string;
}

export function runPlacement(opts: PlacementCheckOptions): CheckResult {
  const treeDir = opts.treeDir ?? resolve(opts.repoRoot, "tree");
  const findings: CheckFinding[] = placementHazards({ repoRoot: opts.repoRoot, treeDir })
    .filter((h) => h.kind === "different-repo" || h.kind === "cross-device")
    .map((h) => ({
      file: treeDir,
      line: 0,
      rule: h.kind === "different-repo" ? "placement-different-repo" : "placement-cross-device",
      message: h.message,
      severity: "warning" as const,
      kind: "task" as const,
    }));
  return { id: "placement", tool: "placement", ok: true, ...capFindings(findings) };
}
