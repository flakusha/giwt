// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import type { WorktreeConfig } from "../utils/config";
import { gitSyncQuiet } from "../utils/git";
import { raw } from "../utils/output";

export async function runHistoryCompare(rest: string[], config: WorktreeConfig): Promise<void> {
  const a = rest[0];
  const b = rest[1];
  if (!a || !b) throw new Error("history compare: expected <ref-a> <ref-b>");
  const left = gitSyncQuiet(config.repoRoot, "log", "--pretty=%H %s", `${b}..${a}`).split("\n")
    .filter(Boolean);
  const right = gitSyncQuiet(config.repoRoot, "log", "--pretty=%H %s", `${a}..${b}`).split("\n")
    .filter(Boolean);
  raw(`only in ${a}:`);
  for (const l of left) raw(l);
  raw(`only in ${b}:`);
  for (const r of right) raw(r);
}
