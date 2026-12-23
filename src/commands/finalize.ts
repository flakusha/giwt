// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
// size-allow: 300

/**
 * `giwt finalize` public shell.
 *
 * The implementation lives in cohesive submodules under `finalize/`:
 *   - `finalize/lock.ts`         — finalize lock acquisition + FIFO wait queue
 *   - `finalize/lock-report.ts`  — held-lock diagnostics (PID, age, recovery)
 *   - `finalize/state.ts`        — abort-state slot + signal-safe rollback plumbing
 *   - `finalize/gates.ts`        — prechecks + Step-2 check gate + fanout slots
 *   - `finalize/checks.ts`       — check/test runners + failure reporting
 *   - `finalize/merge.ts`        — squash-message/CLI arg helpers (--onto)
 *   - `finalize/staging.ts`      — Step 5 merge in an ephemeral staging worktree
 *   - `finalize/run.ts`          — runFinalize orchestration (Steps 1–5c)
 *   - `finalize/teardown.ts`     — Steps 6/7 worktree + branch teardown
 *   - `finalize/jj.ts`           — jj op-log finalize (revert on gate failure)
 *   - `finalize/pijul.ts`        — pijul commutation finalize (no rebase/CAS)
 *
 * Every historically exported name stays importable from this module path.
 */

import { existsSync } from "fs";
import { resolve } from "path";
import { findWorktree, ledgerDirOf, resolveBranch, type WorktreeConfig } from "../utils/config";
import { isolatedGitEnv, isProtected } from "../utils/git";
import { appendGripe } from "../utils/ledger";
import { log, raw } from "../utils/output";
import { activeRun } from "../utils/runlog";
import { assertGitMutationAllowed } from "../vcs/guard";
import { defaultJjSpawn } from "../vcs/jj";
import { defaultPijulSpawn } from "../vcs/pijul";
import { installFailureGripe, runCheck, runTests } from "./finalize/checks";
import { checkDevMergeable, holdCheckFanoutSlot } from "./finalize/gates";
import { finalizeWithJjOpLog } from "./finalize/jj";
import { acquireFinalizeLock } from "./finalize/lock";
import { parseFinalizeArgs } from "./finalize/merge";
import { finalizeWithPijulCommutation } from "./finalize/pijul";
import { rejectLegacyDryRun, runFinalize } from "./finalize/run";
import {
  installSignalHandlers,
  publishActiveLockRelease,
  releaseActiveCheckSlot,
  releaseActiveStagingTeardown,
  uninstallSignalHandlers,
} from "./finalize/state";

export { resolveDiffBase } from "./finalize/checks";
export {
  acquireFinalizeLock,
  lockRetryDelayMs,
  queuePollDelayMs,
  queueWaitMs,
} from "./finalize/lock";
export { reportHeldLock } from "./finalize/lock-report";
export { parseFinalizeArgs } from "./finalize/merge";

export async function finalize(
  args: string[],
  config: WorktreeConfig,
): Promise<void> {
  // Reject the legacy --dry-run BEFORE parsing: as a positional it became the
  // branch and the operator got `no worktree found for branch '--dry-run'`
  // instead of the remedy (runFinalize's copy of this guard sits past every
  // preflight, so it could not fire first).
  rejectLegacyDryRun(args);
  let gripeBranch = "";
  installFailureGripe(ledgerDirOf(config), () => gripeBranch);
  // finalize is allowed from inside the worktree (e.g. while iterating on it):
  // the explicit branch arg identifies the target worktree, and loadConfig now
  // resolves repoRoot correctly via --git-common-dir regardless of cwd.
  let branch = "";
  let mergeStrategy = "rebase";
  let force = false;
  let gatesFilter = "";
  let skipGatesFilter = "";
  let planGatesFilter = "";
  let jobs = "";
  const parsed = parseFinalizeArgs(args.filter((a) => a !== "--allow-author-override"));
  branch = parsed.branch;
  mergeStrategy = parsed.mergeStrategy;
  force = parsed.force;
  gatesFilter = parsed.gatesFilter;
  skipGatesFilter = parsed.skipGatesFilter;
  planGatesFilter = parsed.planGatesFilter;
  jobs = parsed.jobs;
  gripeBranch = branch;

  if (!["rebase", "squash", "direct"].includes(mergeStrategy)) {
    log("error", `unknown merge strategy '${mergeStrategy}' — use rebase, squash, or direct`);
    process.exit(1);
  }

  if (!branch) {
    log("error", "branch name required");
    log(
      "error",
      "usage: giwt finalize <branch> [--merge-strategy rebase|squash|direct] [--onto <branch>] [--force] [--gates <csv>] [--skip-gates <csv>] [--jobs <n>]",
    );
    process.exit(1);
  }

  // Native backends own their mutation history: dispatch before any git
  // probe, lock or staging work. Git mode keeps its historical path below.
  if (config.settings.vcs.backend === "jj" || config.settings.vcs.backend === "pijul") {
    await runNativeFinalize({ branch, parsed, config });
    return;
  }
  // Err-closed before any git probe, lock, gate or staging mutation: an
  // unregistered backend cannot fall through to the git finalize path.
  assertGitMutationAllowed({ settings: config.settings, where: "finalize" });

  // Resolve directory name to branch name (placement-agnostic: any
  // registered worktree dir, not only config.treeDir). A real branch
  // resolves to itself; ignore the empty no-match result.
  const resolvedBranch = await resolveBranch(config.repoRoot, branch, config.treeDir);
  if (resolvedBranch && resolvedBranch !== branch) {
    log("info", `Resolved '${branch}' → branch '${resolvedBranch}'`);
    branch = resolvedBranch;
    gripeBranch = branch;
  }

  if (isProtected(branch, config.settings.branches.protected)) {
    log("error", `cannot finalize protected branch '${branch}'`);
    process.exit(1);
  }

  const wtPath = findWorktree(branch, config);
  if (!wtPath) {
    log("error", `no worktree found for branch '${branch}'`);
    process.exit(1);
  }

  // Target ref: --onto wins, else the configured root branch
  // (FEAT-merge-in-staging-worktree-with-ref-move). The staging merge moves
  // refs/heads/<target> via update-ref CAS — the dev checkout no longer
  // needs to hold the target, so a detached dev is fine (lazy dev sync
  // warns instead of refusing, and never auto-stashes).
  const targetBranch = parsed.onto || config.settings.branches.root;
  const refCheck = Bun.spawnSync(
    ["git", "-C", config.repoRoot, "show-ref", "--verify", "--quiet", `refs/heads/${targetBranch}`],
    {
      env: isolatedGitEnv(),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (refCheck.exitCode !== 0) {
    log("error", `target branch '${targetBranch}' not found`);
    raw(`  Then: pass --onto <branch>, or set [branches] root in giwt.toml`);
    process.exit(1);
  }

  // Fail-fast precheck only: the authoritative mergeable check re-runs under
  // the lock just before the merge — across minutes of gates this pre-lock
  // result goes stale (TOCTOU), so it must never be the sole guard.
  checkDevMergeable(config.repoRoot);
  // The lock + signal handlers are acquired at the MERGE phase, not here:
  // steps 1-4 (checks, tests) run unlocked so a queued finalizer ages its
  // base by seconds instead of the whole gate storm
  // (FEAT-narrow-finalize-lock-to-merge-steps).
  //
  // Gates-phase signal path, stated explicitly: with no handler installed a
  // SIGINT/SIGTERM/SIGHUP takes Node's default disposition and terminates
  // the process. That is safe — no lock is held, no merge is in progress,
  // and the `process.on('exit')` cleanup is not installed yet either, so
  // there is nothing to roll back and nothing to release.
  const runMergePhase = <T>(merge: () => T): T => {
    const releaseFinalizeLock = acquireFinalizeLock(config.repoRoot);
    // Publish the release fn so the `process.on('exit')` cleanup (installed
    // by installSignalHandlers) can call it on every termination path —
    // including operator-error paths inside the merge phase that call
    // `process.exit(1)` directly and bypass this try/finally. The finally
    // still calls release() on the success/error path; release is
    // idempotent so the `exit` handler and the finally racing is harmless.
    publishActiveLockRelease(releaseFinalizeLock);
    // Install signal handlers AFTER acquiring the lock. Order matters:
    // 1. lock first — so a signal can't race against an unlocked dev tree;
    // 2. handlers second — they release the lock during rollback.
    // Uninstall runs in `finally` BEFORE clearing the module-scoped release,
    // otherwise the handler could be invoked after the release fn is gone and
    // try to call a stale closure. The signal exit code (130) is propagated
    // by process.exit inside the handler, so the cleanup below only runs on
    // the happy / operator-error path.
    installSignalHandlers();
    try {
      // Re-check under the lock: the pre-gates check went stale across the
      // gate storm. A dev checkout that turned dirty mid-gates (staged
      // entries, mid-merge sentinels) must refuse here instead of being
      // stashed through the merge.
      checkDevMergeable(config.repoRoot);
      return merge();
    } finally {
      uninstallSignalHandlers();
      // Tear down any staging worktree the merge phase left published (a
      // thrown merge error unwinds here before main() exits — without this
      // the `.finalize-*` dir would linger until the next finalize/abort).
      releaseActiveStagingTeardown();
      releaseFinalizeLock();
      publishActiveLockRelease(null);
    }
  };
  try {
    await runFinalize({
      branch,
      mergeStrategy,
      force,
      gatesFilter,
      skipGatesFilter,
      planGatesFilter,
      jobs,
      config,
      wtPath,
      targetBranch,
      runMergePhase,
      args,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    appendGripe(ledgerDirOf(config), branch, `finalize ${branch} failed: ${reason}`);
    throw error;
  }
}

/** Native-backend finalize: gates run through giwt's bounded pool first. */
async function runNativeFinalize({
  branch,
  parsed,
  config,
}: {
  branch: string;
  parsed: ReturnType<typeof parseFinalizeArgs>;
  config: WorktreeConfig;
}): Promise<void> {
  const nativeWt = findWorktree(branch, config);
  if (!nativeWt) {
    log("error", `no worktree found for branch '${branch}'`);
    process.exit(1);
  }
  const target = parsed.onto || config.settings.branches.root;
  const runGates = (): void => {
    const checkArgs: string[] = [];
    if (parsed.gatesFilter) checkArgs.push("--gates", parsed.gatesFilter);
    else if (parsed.skipGatesFilter) checkArgs.push("--skip-gates", parsed.skipGatesFilter);
    if (parsed.jobs) checkArgs.push("--jobs", parsed.jobs);
    if (!existsSync(resolve(nativeWt, "bun.lock"))) {
      log("warn", "Skipped gates: no bun.lock found");
      return;
    }
    // giwt's bounded check pool is the gate substrate (never `jj run`).
    // runCheckGateStep is git-only (merge-base), so hold the same slot here
    // and pass the target ref directly as the diff base.
    const admission = holdCheckFanoutSlot(config);
    try {
      const rec = activeRun();
      if (
        !runCheck({
          wtPath: nativeWt,
          diffBase: target,
          extraCheckArgs: checkArgs,
          config,
          env: {
            GIWT_CHECK_SLOT_HELD: admission.held ? "1" : "0",
            GIWT_CHECK_AVAILABLE_MEM_MB: String(admission.availableMemMb),
            GIWT_CHECK_SLOT_CAPACITY: String(admission.capacity),
          },
          ...(rec !== null
            ? {
              capturePath: rec.capturePath("check.log"),
              reportCapturePath: rec.capturePath("check-report.json"),
            }
            : {}),
        })
      ) {
        throw new Error("checks failed");
      }
    } finally {
      releaseActiveCheckSlot();
    }
    if (
      !runTests({ wtPath: nativeWt, config, capturePath: activeRun()?.capturePath("test.log") })
    ) {
      throw new Error("tests failed");
    }
  };
  const summary = config.settings.vcs.backend === "jj"
    ? await finalizeWithJjOpLog({
      root: config.repoRoot,
      branch,
      ontop: target,
      spawn: defaultJjSpawn,
      runGates,
    })
    : await finalizeWithPijulCommutation({
      // pijul changes are recorded in the agent clone, not the shared repo.
      root: nativeWt,
      branch,
      spawn: defaultPijulSpawn,
      runGates,
    });
  log("success", `${summary.backend} finalize complete for '${branch}'`);
}
