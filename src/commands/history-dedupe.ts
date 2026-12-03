// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt history dedupe --across <dir>` — read-only cross-repo fingerprint
 * report. Split from the history family shell for the file-size budget.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { crossRepoMatches } from "../history/ledger";
import type { WorktreeConfig } from "../utils/config";
import { type OutFormat, renderRecords } from "../utils/emit";
import { log, raw } from "../utils/output";

export function runHistoryDedupe(opts: {
  rest: string[];
  config: WorktreeConfig;
  format: OutFormat;
  usageError: (message: string) => never;
}): void {
  const { rest, config, format, usageError } = opts;
  let across: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--across" || arg.startsWith("--across=")) {
      across = arg.startsWith("--across=") ? arg.slice(9) : rest[++i];
      if (across === undefined || across === "") usageError("dedupe: --across requires a dir");
    } else {
      usageError(`dedupe: unknown flag '${arg}'`);
    }
  }
  const dir = resolve(across ?? usageError("dedupe: --across <dir> is required"));
  if (!existsSync(dir)) usageError(`dedupe: no such directory '${across}'`);

  const matches = crossRepoMatches({ repoRoot: config.repoRoot, acrossDir: dir });
  if (format !== "human") {
    raw(renderRecords(matches, format, {
      emoji: (record) => {
        const m = record as { project: string; sha: string; localSha: string; };
        return `🔁 ${m.project} ${m.sha.slice(0, 8)} ≈ ${m.localSha.slice(0, 8)}`;
      },
    }));
    return;
  }
  log("info", `${matches.length} cross-repo fingerprint match(es)`);
  for (const match of matches) {
    raw(`  ${match.project} ${match.sha} ≈ local ${match.localSha} (${match.hash.slice(0, 12)})`);
  }
}
