// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import type { WorktreeConfig } from "../utils/config";
import { gitSyncQuiet } from "../utils/git";
import { raw } from "../utils/output";

export async function runHistorySearch(rest: string[], config: WorktreeConfig): Promise<void> {
  const query = (rest[0] ?? "").toLowerCase();
  if (!query) throw new Error("history search: expected <query>");
  const out = gitSyncQuiet(config.repoRoot, "log", "--all", "--pretty=%H%x09%s");
  const lines = out.split("\n").filter(Boolean);
  const matches = lines.filter((l) => l.toLowerCase().includes(query));
  if (matches.length === 0) {
    raw("no matches");
    return;
  }
  for (const m of matches) raw(m);
}
