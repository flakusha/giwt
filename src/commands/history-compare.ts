// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { compareCommitSets } from "../history/compare";
import type { WorktreeConfig } from "../utils/config";
import { raw } from "../utils/output";

export async function runHistoryCompare(rest: string[], config: WorktreeConfig): Promise<void> {
  const a = rest[0];
  const b = rest[1];
  if (!a || !b) throw new Error("history compare: expected <ref-a> <ref-b>");
  const { aOnly, bOnly } = compareCommitSets({ repoRoot: config.repoRoot, refA: a, refB: b });
  raw(`only in ${a} (by patch-id):`);
  for (const commit of aOnly) raw(`${commit.sha}\t${commit.subject}`);
  raw(`only in ${b} (by patch-id):`);
  for (const commit of bOnly) raw(`${commit.sha}\t${commit.subject}`);
}
