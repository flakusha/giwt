// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Configuration utilities for worktree management
 */

import { existsSync, symlinkSync } from "fs";
import { basename, dirname, resolve } from "path";
import { gitConfigSet } from "./config-writes";
import { findRepoRoot, getWorktreeRoot, gitSync, gitSyncQuiet } from "./git";
import { log } from "./output";
import { type GiwtSettings, loadSettings } from "./settings";

export interface WorktreeConfig {
  repoRoot: string;
  /** Per-invocation checkout root: worktree root when invoked inside
   *  tree/<branch>, otherwise identical to repoRoot. Plan-file sync lands
   *  here, not in the main checkout. Run records do NOT: they live under
   *  repoRoot so a finalize that removes this tree keeps its evidence. */
  worktreeRoot: string;
  treeDir: string;
  /** Dir holding .ledger.jsonl. Defaults to treeDir (today's behaviour
   *  exactly); set via [paths] ledger_dir / GIWT_LEDGER_DIR to decouple the
   *  ledger from tree moves. Optional so test literals keep compiling —
   *  ledgerDirOf() falls back to treeDir. */
  ledgerDir?: string;
  /** Effective layered settings (defaults < global < local file). */
  settings: GiwtSettings;
  agentGpgKeyId?: string;
  agentGpgName?: string;
  agentGpgEmail?: string;
}

async function findCredentials(startDir: string): Promise<string | null> {
  let dir = startDir;
  while (dir !== "/") {
    const credentialsPath = resolve(dir, ".credentials.env");
    const exists = await Bun.file(credentialsPath).exists();
    if (exists) {
      return dir;
    }
    dir = dirname(dir);
  }
  return null;
}

/** Strip surrounding quotes (shell .env style) — old shell eval stripped them implicitly. */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/** Canonical tree-dir env: GIWT_TREE_DIR wins over legacy TREE_DIR alias. */
export function treeDirFromEnv(): string | undefined {
  return process.env.GIWT_TREE_DIR ?? process.env.TREE_DIR;
}

export async function loadConfig(): Promise<WorktreeConfig> {
  // Resolve the main repo root via git so the CLI works correctly when
  // invoked from inside a linked worktree (tree/<branch>). REPO_ROOT remains
  // an opt-in escape hatch for CI / non-standard layouts.
  const repoRoot = process.env.REPO_ROOT ?? findRepoRoot();
  // REPO_ROOT (CI escape hatch) pins the invocation root to the same root;
  // otherwise resolve the checkout actually running so worktree invocations
  // keep their run records and plan files local.
  const worktreeRoot = process.env.REPO_ROOT ? repoRoot : getWorktreeRoot();
  const settings = loadSettings(repoRoot);
  const treeDir = treeDirFromEnv() ?? resolve(repoRoot, settings.paths.tree);
  const ledgerDir = process.env.GIWT_LEDGER_DIR
    ?? (settings.paths.ledgerDir ? resolve(repoRoot, settings.paths.ledgerDir) : treeDir);

  // Load agent credentials from main repo
  const mainRepoRoot = await findCredentials(repoRoot);
  let agentGpgKeyId: string | undefined;
  let agentGpgName: string | undefined;
  let agentGpgEmail: string | undefined;

  if (mainRepoRoot) {
    const credentialsPath = resolve(mainRepoRoot, ".credentials.env");
    const content = await Bun.file(credentialsPath).text();
    for (const line of content.split("\n")) {
      if (line.startsWith("AGENT_GPG_KEY_ID=")) {
        agentGpgKeyId = unquote(line.split("=")[1]!);
      } else if (line.startsWith("AGENT_GPG_NAME=")) {
        agentGpgName = unquote(line.split("=")[1]!);
      } else if (line.startsWith("AGENT_GPG_EMAIL=")) {
        agentGpgEmail = unquote(line.split("=")[1]!);
      }
    }
  }

  return {
    repoRoot,
    worktreeRoot,
    treeDir,
    ledgerDir,
    settings,
    ...(agentGpgKeyId !== undefined && { agentGpgKeyId }),
    ...(agentGpgName !== undefined && { agentGpgName }),
    ...(agentGpgEmail !== undefined && { agentGpgEmail }),
  };
}

/**
 * Map a branch name to its tree-directory name. The slash→dash mapping is
 * intentionally lossy (`feature/foo` and `feature-foo` collide): a reversible
 * encoding would rename every existing tree dir on disk, breaking already-
 * checked-out worktrees. Collisions are surfaced at lookup time by
 * `findWorktree`, which verifies the default path's checked-out branch before
 * trusting it and falls back to `git worktree list` otherwise.
 */
export function branchToPath(branch: string): string {
  return branch.replace(/\//g, "-");
}

/**
 * Configure `commit.gpgsign` and `user.signingkey` for a freshly-created
 * worktree. Silent on cold cache: only logs success when both the public
 * AND secret keys are present, so a missing-key environment silently
 * falls back to unsigned commits (matches the prior create/new-branch
 * behavior). Use `assertAgentGpgUnlocked` from utils/gpg.ts for the
 * exit-on-cold path that sign.ts and merge.ts take.
 */
export function configureGpgSigningSilently(
  wtPath: string,
  agentGpgKeyId: string | undefined,
): void {
  if (!agentGpgKeyId) return;
  const gpgCheck = Bun.spawnSync(
    ["gpg", "--list-keys", agentGpgKeyId],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (gpgCheck.exitCode !== 0) return;
  const secretCheck = Bun.spawnSync(
    ["gpg", "--list-secret-keys", agentGpgKeyId],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (secretCheck.exitCode !== 0) return;
  gitConfigSet({
    root: wtPath,
    entries: [
      { key: "commit.gpgsign", value: "true" },
      { key: "user.signingkey", value: agentGpgKeyId },
    ],
    reason: "gpg signing setup (worktree create)",
  });
  log("success", `GPG signing enabled (key: ${agentGpgKeyId.slice(0, 8)}...)`);
}

/**
 * Find the worktree checked out on `branch`.
 *
 * Fast path: the default `treeDir/<dirName>` path. Because `branchToPath` is
 * lossy (`feature/foo` → `feature-foo`), an existing directory there is only
 * trusted after verifying its HEAD actually points at `branch` — a different
 * branch means a name collision, which is logged and the scan proceeds.
 *
 * Fallback: `git worktree list --porcelain` from the main checkout, so
 * worktrees created at custom paths (outside treeDir) are still found.
 * Returns null when no listed worktree has `branch` checked out.
 */
export function findWorktree(branch: string, config: WorktreeConfig): string | null {
  const dirName = branchToPath(branch);
  const wtPath = resolve(config.treeDir, dirName);
  if (existsSync(resolve(wtPath, ".git"))) {
    const headRef = gitSyncQuiet(wtPath, "symbolic-ref", "--short", "HEAD");
    if (headRef === branch) return wtPath;
    if (headRef) {
      log("error", `path collision: ${wtPath} holds branch '${headRef}', not '${branch}'`);
    }
  }
  return findListedWorktree(config.repoRoot, branch);
}

/**
 * Scan `git worktree list --porcelain` for a worktree with `branch` checked
 * out. Skips detached entries; requires an exact branch-name match.
 */
function findListedWorktree(repoRoot: string, branch: string): string | null {
  const porcelain = gitSyncQuiet(repoRoot, "worktree", "list", "--porcelain");
  let path = "";
  let currentBranch = "";
  let detached = false;
  for (const line of porcelain.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("worktree ")) {
      if (path && currentBranch === branch && !detached) return path;
      path = trimmed.slice(9);
      currentBranch = "";
      detached = false;
    } else if (trimmed.startsWith("branch ")) {
      currentBranch = trimmed.slice(7).replace(/^refs\/heads\//, "");
    } else if (trimmed === "detached") {
      detached = true;
    }
  }
  return path && currentBranch === branch && !detached ? path : null;
}

/** Ledger dir for a config: explicit ledgerDir, else treeDir (back-compat
 *  for configs built as literals without the field). */
export function ledgerDirOf(config: WorktreeConfig): string {
  return config.ledgerDir ?? config.treeDir;
}

/**
 * Symlink root `.credentials.env` into a worktree so worktree-local scripts
 * (gpg-unlock) find agent GPG identity without a
 * parent-walk. Mirrors the node_modules symlink: same pattern, same
 * idempotency, same skip-if-present.
 * @param repoRoot
 * @param wtPath
 */
export function linkWorktreeCredentials(repoRoot: string, wtPath: string): void {
  const mainCreds = resolve(repoRoot, ".credentials.env");
  const wtCreds = resolve(wtPath, ".credentials.env");
  if (existsSync(mainCreds) && !existsSync(wtCreds)) {
    symlinkSync(mainCreds, wtCreds);
    log("success", ".credentials.env linked");
  }
}

// oxlint-disable-next-line giwt-style/options-object-params -- public API compatibility promise
export async function resolveBranch(
  repoRoot: string,
  input: string,
  treeDir?: string,
): Promise<string> {
  // Check if it's a valid branch
  try {
    gitSync(repoRoot, "rev-parse", "--verify", input);
    return input;
  } catch {
    // Directory name under configured treeDir (arg > env > settings); legacy tree/ probed second.
    const dirName = branchToPath(input);
    const root = treeDir ?? treeDirFromEnv()
      ?? resolve(repoRoot, loadSettings(repoRoot).paths.tree);
    const candidates = [...new Set([resolve(root, dirName), resolve(repoRoot, "tree", dirName)])];
    for (const worktreePath of candidates) {
      const gitExists = await Bun.file(resolve(worktreePath, ".git")).exists();
      if (!gitExists) continue;
      const headRef = gitSyncQuiet(worktreePath, "symbolic-ref", "--short", "HEAD");
      if (headRef) return headRef;
    }
    // Placement-agnostic fallback: a registered worktree whose directory is
    // named dirName, wherever it lives — its porcelain branch is the answer.
    let path = "";
    for (const line of gitSyncQuiet(repoRoot, "worktree", "list", "--porcelain").split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("worktree ")) {
        path = trimmed.slice(9);
      } else if (trimmed.startsWith("branch ") && path && basename(path) === dirName) {
        return trimmed.slice(7).replace(/^refs\/heads\//, "");
      }
    }
    return "";
  }
}
