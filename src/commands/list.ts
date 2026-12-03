// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * List command — show all worktrees with status
 */

import type { WorktreeConfig } from "../utils/config";
import { parseOutFlags, renderRecords } from "../utils/emit";
import type { GitWorktree } from "../utils/git";
import { getStatus, getWorktrees } from "../utils/git";
import { colorize, log, raw, section } from "../utils/output";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { commitAge, parseStaleAfter } from "./list-age";
import { staleReasons } from "./worktree-registry";

/** Records for --json/--toml/--emoji: one per worktree, the same facts the
 *  human view prints (branch, path, short HEAD, sync state, staleness). */
async function listRecords(opts: {
  repoRoot: string;
  worktrees: GitWorktree[];
  staleAfterMs?: number;
}): Promise<Array<Record<string, unknown>>> {
  const { repoRoot, worktrees, staleAfterMs } = opts;
  const records: Array<Record<string, unknown>> = [];
  for (const wt of worktrees) {
    const branch = wt.branch.replace("refs/heads/", "");
    const stale = staleReasons(repoRoot, wt);
    const age = commitAge({ repoRoot, branch });
    const rec: Record<string, unknown> = {
      branch,
      path: wt.path,
      head: /^0+$/.test(wt.HEAD) ? null : wt.HEAD.slice(0, 8),
      last_commit_at: age.lastCommitAt,
      age_days: age.ageDays,
    };
    if (staleAfterMs !== undefined && age.ageMs !== null && age.ageMs > staleAfterMs) {
      rec.staleCommit = true;
    }
    if (stale.dirMissing || stale.refMissing) {
      rec.stale = [
        stale.dirMissing ? "directory missing" : null,
        stale.refMissing ? "branch ref missing" : null,
      ].filter((reason) => reason !== null).join(", ");
    } else {
      try {
        const status = await getStatus(repoRoot, branch);
        rec.ahead = status.ahead;
        rec.behind = status.behind;
      } catch {
        // Sync state unknown — omitted rather than fabricated to 0.
      }
    }
    records.push(rec);
  }
  return records;
}

export async function listWorktrees(
  args: string[] = [],
  config?: WorktreeConfig,
): Promise<void> {
  const { format } = parseOutFlags(args);
  if (args.filter((a) => a === "--json" || a === "--toml" || a === "--emoji").length > 1) {
    log("warn", `multiple output flags given — using --${format}`);
  }
  let staleAfterMs: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg !== "--stale-after" && !arg.startsWith("--stale-after=")) continue;
    const value = arg.startsWith("--stale-after=") ? arg.slice(14) : args[++i];
    if (value === undefined) {
      log("error", "--stale-after requires <n><s|m|h|d>");
      process.exitCode = 1;
      return;
    }
    try {
      staleAfterMs = parseStaleAfter(value);
    } catch (error) {
      log("error", error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
      return;
    }
  }
  const repoRoot = config?.repoRoot;
  const worktrees = await getWorktrees(repoRoot!);

  if (format !== "human") {
    const records = await listRecords({
      repoRoot: repoRoot!,
      worktrees,
      ...(staleAfterMs !== undefined ? { staleAfterMs } : {}),
    });
    // TOML has no null; omit unborn HEAD and unknown ages rather than crashing stringify.
    if (format === "toml") {
      for (const rec of records) {
        if (rec.head === null) delete rec.head;
        if (rec.last_commit_at === null) delete rec.last_commit_at;
        if (rec.age_days === null) delete rec.age_days;
      }
    }
    raw(renderRecords(records, format, {
      emoji: (record) => {
        const rec = record as {
          branch: string;
          stale?: string;
          ahead?: number;
          behind?: number;
        };
        const sync = rec.stale
          ? ` ⚠️ ${rec.stale}`
          : typeof rec.ahead !== "number" || typeof rec.behind !== "number"
          ? " ❓ sync unknown"
          : rec.ahead || rec.behind
          ? ` ↑${rec.ahead} ↓${rec.behind}`
          : " ✅";
        return `📁 ${rec.branch}${sync}`;
      },
    }));
    return;
  }

  const protectedBranches = config?.settings.branches.protected
    ?? DEFAULT_SETTINGS.branches.protected;

  if (worktrees.length === 0) {
    log("info", "No worktrees found");
    return;
  }

  section("Worktrees");

  for (const wt of worktrees) {
    const branch = wt.branch.replace("refs/heads/", "");
    const isProt = protectedBranches.includes(branch);

    const label = isProt
      ? `${colorize(branch, "gray")} ${colorize("(protected)", "gray")}`
      : colorize(branch, "cyan");

    // Reconcile against git reality: entries whose directory or branch ref
    // vanished are marked stale instead of masquerading as healthy —
    // ticket FIX-stale-worktree-registry.
    const stale = staleReasons(repoRoot!, wt);
    if (stale.dirMissing || stale.refMissing) {
      const reasons = [
        stale.dirMissing ? "directory missing" : null,
        stale.refMissing ? "branch ref missing" : null,
      ].filter((reason) => reason !== null).join(", ");

      raw(`\n  ${label} ${colorize(`(stale: ${reasons})`, "red")}`);
      raw(`    path: ${wt.path}`);
      const headShort = /^0+$/.test(wt.HEAD) ? "<unknown>" : wt.HEAD.slice(0, 8);
      const pruneHint = branch ? `giwt remove ${branch}` : "git worktree prune";
      raw(`    HEAD: ${headShort} — stale; prune with: ${pruneHint}`);
      continue;
    }

    raw(`\n  ${label}`);
    raw(`    path: ${wt.path}`);
    if (staleAfterMs !== undefined) {
      const age = commitAge({ repoRoot: repoRoot!, branch });
      if (age.ageMs !== null && age.ageMs > staleAfterMs) {
        raw(`    stale: last commit ${age.ageDays} day(s) ago`);
      }
    }

    try {
      const status = await getStatus(repoRoot!, branch);
      const headShort = wt.HEAD.slice(0, 8);

      let syncLabel = "";
      if (status.ahead > 0 && status.behind > 0) {
        syncLabel = `${colorize(`ahead ${status.ahead}`, "green")} ${
          colorize(`behind ${status.behind}`, "red")
        }`;
      } else if (status.ahead > 0) {
        syncLabel = colorize(`ahead ${status.ahead}`, "green");
      } else if (status.behind > 0) {
        syncLabel = colorize(`behind ${status.behind}`, "red");
      } else {
        syncLabel = "up to date";
      }

      raw(`    HEAD: ${headShort} — ${syncLabel}`);
    } catch {
      raw(`    HEAD: ${wt.HEAD.slice(0, 8)}`);
    }
  }

  raw("");
}
