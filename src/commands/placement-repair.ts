// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement repair` — restore moved/corrupted worktree pointers:
 * normalize symlinked `.git` files, run `git worktree repair`, then
 * normalize again. `--dry-run` only reports. No prune (abort owns it).
 */

import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { getWorktrees, isolatedGitEnv } from "../utils/git";
import { log, outcomeLine, raw } from "../utils/output";
import { normalizeDotGitFile } from "./worktree-registry";

export const REPAIR_USAGE = "usage: giwt placement repair [--dry-run]";

function describeDotGit(wtPath: string): string {
  const dotGit = join(wtPath, ".git");
  try {
    const st = lstatSync(dotGit);
    if (st.isSymbolicLink()) return `symlink -> ${readlinkSync(dotGit)} (needs normalize)`;
    if (!st.isFile()) return "not a regular file";
    const body = readFileSync(dotGit, "utf8").trim();
    if (!body.startsWith("gitdir: ")) return "regular-file malformed (no gitdir prefix)";
    const admin = resolve(wtPath, body.slice("gitdir: ".length).trim());
    return existsSync(admin) ? "regular-file ok" : `regular-file stale (gitdir ${admin} missing)`;
  } catch {
    return "missing";
  }
}

function normalizeAll(paths: string[]): number {
  let n = 0;
  for (const p of paths) {
    if (normalizeDotGitFile(p)) n++;
  }
  return n;
}

/** Normalize → `git worktree repair` → normalize. Throws on repair failure. */
export async function repairWorktrees(config: WorktreeConfig): Promise<{ normalized: number; }> {
  const paths = (await getWorktrees(config.repoRoot)).map((w) => w.path);
  // Normalize first: `git worktree repair` itself refuses a symlinked
  // `.git` ("not a file"), so restore the shape before git will run;
  // the post-repair pass catches any recurrence.
  let normalized = normalizeAll(paths);
  const res = Bun.spawnSync(["git", "-C", config.repoRoot, "worktree", "repair"], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (res.exitCode !== 0) {
    throw new Error(
      `git worktree repair failed (${res.exitCode}): ${res.stderr.toString().trim()}`,
    );
  }
  normalized += normalizeAll(paths);
  return { normalized };
}

export async function runRepair(args: string[], config: WorktreeConfig): Promise<void> {
  let dryRun = false;
  for (const arg of args) {
    if (arg === "--dry-run") dryRun = true;
    else {
      log("error", "unknown flag " + arg);
      log("error", REPAIR_USAGE);
      process.exitCode = 1;
      return;
    }
  }
  let worktrees;
  try {
    worktrees = await getWorktrees(config.repoRoot);
  } catch (e) {
    log("error", `placement repair: ${(e as Error).message}`);
    process.exitCode = 1;
    return;
  }
  raw("placement repair report");
  raw(`mode: ${dryRun ? "dry-run" : "apply"}`);
  raw("worktrees:");
  if (worktrees.length === 0) raw("  (none)");
  for (const wt of worktrees) raw(`  ${wt.path}: .git ${describeDotGit(wt.path)}`);
  raw("plan:");
  raw("  normalize symlinked .git pointer files");
  raw("  git worktree repair (at repoRoot)");
  raw("  normalize symlinked .git pointer files");
  if (dryRun) {
    raw("dry-run: nothing written (pass without --dry-run to execute)");
    return;
  }
  let normalized: number;
  try {
    normalized = (await repairWorktrees(config)).normalized;
  } catch (e) {
    log("error", (e as Error).message);
    process.exitCode = 1;
    return;
  }
  raw(`normalized: ${normalized} symlinked .git pointer(s)`);
  outcomeLine(true, `placement repair completed (${normalized} normalized)`);
}
