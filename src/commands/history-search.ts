// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { searchHistory } from "../history/search";
import type { WorktreeConfig } from "../utils/config";
import { raw } from "../utils/output";

export async function runHistorySearch(rest: string[], config: WorktreeConfig): Promise<void> {
  const query = rest[0] ?? "";
  if (!query) throw new Error("history search: expected <query>");
  const hits = searchHistory({ repoRoot: config.repoRoot, query });
  if (hits.length === 0) {
    raw("no matches");
    return;
  }
  for (const hit of hits) {
    raw(`${hit.sha}\t${hit.subject}${hit.match === "subject" ? "" : `\t${hit.match}`}`);
  }
}
