// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { existsSync } from "fs";
import { ledgerDirOf, type WorktreeConfig } from "../../utils/config";
import { isolatedGitEnv } from "../../utils/git";
import { appendGripe } from "../../utils/ledger";
import { log, outcomeLine, raw } from "../../utils/output";
import { activeRun } from "../../utils/runlog";
import { normalizeDotGitFile } from "../worktree-registry";
import { pruneWorktreeScratch } from "./scratch-prune";

export interface TeardownOptions {
  branch: string;
  wtPath: string;
  config: WorktreeConfig;
  alreadyMerged: boolean;
  targetBranch: string;
  /** Report the scratchpad prune plan instead of applying it. */
  dryRun?: boolean;
}

/**
 * Finalize teardown: remove the worktree (Step 6) and delete its branch
 * (Step 7, forced when the plain -d refuses), then print the closing
 * summary. Part of finalize's contract even when the target already
 * contained the branch — skipping leaks the worktree directory, its
 * .git/worktrees admin entry, and the branch ref while reporting success.
 *
 * Failures are fatal: a worktree that cannot be removed (or a branch that
 * cannot be deleted at all) exits 1 instead of falling through to the
 * success summary. A worktree dir removed externally between the merge and
 * the teardown is handled gracefully: the stale registration is pruned and
 * the branch deletion still proceeds.
 */
export function teardownFinalizedWorktree({
  branch,
  wtPath,
  config,
  alreadyMerged,
  targetBranch,
  dryRun = false,
}: TeardownOptions): void {
  // Step 6a: prune the scratchpad the worktree accumulated before it goes.
  if (existsSync(wtPath)) {
    pruneWorktreeScratch({ wtPath, config, dryRun });
  }

  // Step 6: Remove worktree
  log("info", "Step 6: Removing worktree...");
  if (!existsSync(wtPath)) {
    log("info", "Worktree already removed externally — pruning stale registration");
    Bun.spawnSync(["git", "worktree", "prune"], {
      env: isolatedGitEnv(),
      stdout: "pipe",
      stderr: "pipe",
      cwd: config.repoRoot,
    });
  } else {
    normalizeDotGitFile(wtPath);
    const removeResult = Bun.spawnSync(["git", "worktree", "remove", wtPath, "--force"], {
      env: isolatedGitEnv(),
      stdout: "pipe",
      stderr: "pipe",
      cwd: config.repoRoot,
    });
    if (removeResult.exitCode !== 0) {
      const stderr = removeResult.stderr.toString().trim();
      log("error", `Failed to remove worktree: ${stderr}`);
      raw(`  Remove manually: git worktree remove ${wtPath}`);
      appendGripe(
        ledgerDirOf(config),
        branch,
        `finalize ${branch}: failed to remove worktree: ${stderr}`,
      );
      activeRun()?.outcome({ failedGates: ["teardown"] });
      process.exit(1);
    }
    log("success", "Worktree removed");
  }

  // Step 7: Delete branch
  log("info", "Step 7: Deleting branch...");
  const revParse = Bun.spawnSync(
    ["git", "-C", config.repoRoot, "rev-parse", `refs/heads/${branch}`],
    { env: isolatedGitEnv(), stdout: "pipe", stderr: "pipe" },
  );
  const tip = revParse.exitCode === 0 ? revParse.stdout.toString().trim() : "";
  const deleteResult = Bun.spawnSync(["git", "-C", config.repoRoot, "branch", "-d", branch], {
    env: isolatedGitEnv(),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (deleteResult.exitCode === 0) {
    log("success", "Branch deleted");
  } else if (!tip) {
    // The branch vanished under us (already deleted externally): nothing to
    // delete and no tip to recover — do not print a sha-less remedy.
    log("info", `Branch '${branch}' is already gone`);
  } else {
    log("warn", `branch -d refused: ${deleteResult.stderr.toString().trim()}`);
    log(
      "warn",
      `Force-deleting '${branch}' — unmerged commits discarded; tip ${tip}; recover with: git fsck --lost-found && git branch ${branch} ${tip}`,
    );
    const forceResult = Bun.spawnSync(
      ["git", "-C", config.repoRoot, "branch", "-D", branch],
      { env: isolatedGitEnv(), stdout: "pipe", stderr: "pipe" },
    );
    if (forceResult.exitCode !== 0) {
      const stderr = forceResult.stderr.toString().trim();
      log("error", `Failed to delete branch '${branch}': ${stderr}`);
      raw(`  Delete manually: git branch ${branch} ${tip}`);
      appendGripe(
        ledgerDirOf(config),
        branch,
        `finalize ${branch}: failed to delete branch: ${stderr}`,
      );
      activeRun()?.outcome({ failedGates: ["teardown"] });
      process.exit(1);
    }
    log("success", "Branch deleted (forced)");
  }

  raw("");
  const summary = alreadyMerged
    ? `already contained in ${targetBranch}`
    : `merged to ${targetBranch}`;
  log(
    "success",
    alreadyMerged
      ? `Finalized '${branch}' — already contained in ${targetBranch}`
      : `Finalized '${branch}' — merged to ${targetBranch}`,
  );
  // The one-line outcome contract: finalize ends with exactly one
  // `ok finalize <summary> · run <id>` line.
  outcomeLine(true, summary);
}
