// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { existsSync, readdirSync, rmSync } from "fs";
import { resolve } from "path";
import { getWorktrees, gitSync, isolatedGitEnv } from "../utils/git";
import { colorize, log, raw } from "../utils/output";
import { discoverWorktreeDirs } from "../utils/worktree-discovery";
import { assertGitMutationAllowed } from "../vcs/guard";
import { normalizeDotGitFile } from "./worktree-registry";

export async function execute(
  _args: string[],
  config: Awaited<ReturnType<typeof import("../index").loadConfig>>,
): Promise<void> {
  assertGitMutationAllowed({ settings: config.settings, where: "giwt cleanup" });
  log("info", "Checking for stale worktrees...");
  const worktrees = await getWorktrees(config.repoRoot);
  let removed = 0;

  // Placement-agnostic: union of treeDir entries and every registered
  // worktree (porcelain), so sibling/outside-treeDir trees are reaped too.
  const dirs = discoverWorktreeDirs(config);
  if (!existsSync(config.treeDir) && dirs.length === 0) {
    log("info", "no tree/ directory — nothing to clean");
    return;
  }
  for (const { path: wtPath } of dirs) {
    // Find matching worktree entry
    const wt = worktrees.find(w => resolve(w.path) === wtPath);
    if (!wt || !wt.branch) {
      raw(`  ${colorize("Skipped (detached HEAD):", "yellow")} ${wtPath}`);
      continue;
    }

    const branch = wt.branch.replace("refs/heads/", "");

    // Check if branch still exists
    try {
      gitSync(config.repoRoot, "rev-parse", "--verify", branch);
      raw(`  ${colorize("Kept:", "green")} ${wtPath} (branch '${branch}' exists)`);
    } catch {
      raw(`  ${colorize("Removing stale:", "red")} ${wtPath} (branch '${branch}' deleted)`);
      normalizeDotGitFile(wtPath);
      const result = Bun.spawnSync(["git", "-C", config.repoRoot, "worktree", "remove", wtPath], {
        env: isolatedGitEnv(),
        stdout: "pipe",
        stderr: "pipe",
      });
      if (result.exitCode === 0) {
        removed++;
      }
    }
  }

  // Clean up empty directories (treeDir-scoped: husk dirs only exist there)
  for (
    const entry of existsSync(config.treeDir)
      ? readdirSync(config.treeDir, { withFileTypes: true })
      : []
  ) {
    if (!entry.isDirectory()) continue;
    const dirPath = resolve(config.treeDir, entry.name);
    try {
      const remaining = readdirSync(dirPath);
      if (remaining.length === 0) {
        rmSync(dirPath, { recursive: true });
      }
    } catch {
      // skip
    }
  }

  log("success", `Cleanup complete: ${removed} worktree(s) removed`);
}
