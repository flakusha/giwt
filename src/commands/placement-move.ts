// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement move <branch> [--to <dir>]` — physically relocate a
 * registered worktree (rename, EXDEV via staging copy), then repair git
 * pointers. Pre-move advisory only: no process/lsof detection.
 */

import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { getWorktrees, gitSyncQuiet, isolatedGitEnv } from "../utils/git";
import { log, outcomeLine, raw } from "../utils/output";
import { repairWorktrees } from "./placement-repair";
import { isInside } from "./placement-state";

export const MOVE_USAGE = "usage: giwt placement move <branch> [--to <dir>]";

const shortBranch = (ref: string): string => ref.replace(/^refs\/heads\//, "");

function fail(message: string): void {
  log("error", message);
  process.exitCode = 1;
}

function parseMoveArgs(args: string[]): { branch: string; to?: string; } | null {
  let branch: string | undefined;
  let to: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--to") {
      const value = args[++i];
      if (value === undefined) return null;
      to = value;
    } else if (arg.startsWith("--to=")) {
      to = arg.slice("--to=".length);
    } else if (arg.startsWith("-") || branch !== undefined) {
      return null;
    } else {
      branch = arg;
    }
  }
  if (branch === undefined || to === "") return null;
  return to === undefined ? { branch } : { branch, to };
}

/** Cross-device move: copy to a sibling staging dir on the target device,
 *  rename it into place, and only then remove the source. On any failure
 *  the staging dir (created by us) is removed and the source is untouched. */
function moveCrossDevice(src: string, dst: string): boolean {
  const staging = `${dst}.staging-${process.pid}`;
  const cleanup = () => rmSync(staging, { recursive: true, force: true });
  if (existsSync(staging)) {
    fail(`placement move: staging path already exists, refusing: ${staging}`);
    return false;
  }
  try {
    const res = Bun.spawnSync(["cp", "-a", src, staging], { stdout: "pipe", stderr: "pipe" });
    if (res.exitCode !== 0) {
      cleanup();
      fail(`placement move: cp -a failed (${res.exitCode}): ${res.stderr.toString().trim()}`);
      return false;
    }
    if (!existsSync(join(staging, ".git"))) {
      cleanup();
      fail(`placement move: staged copy missing .git at ${staging} (source untouched: ${src})`);
      return false;
    }
    renameSync(staging, dst);
  } catch (e) {
    cleanup();
    fail(`placement move: cross-device move failed: ${(e as Error).message} (source untouched)`);
    return false;
  }
  try {
    rmSync(src, { recursive: true, force: true });
  } catch (e) {
    fail(
      `placement move: moved to ${dst} but removing source ${src} failed: ${
        (e as Error).message
      } — remove it manually`,
    );
    return false;
  }
  return true;
}

export async function runMove(args: string[], config: WorktreeConfig): Promise<void> {
  const parsed = parseMoveArgs(args);
  if (parsed === null) {
    log("error", MOVE_USAGE);
    process.exitCode = 1;
    return;
  }
  const branch = shortBranch(parsed.branch);
  let worktrees;
  try {
    worktrees = await getWorktrees(config.repoRoot);
  } catch (e) {
    fail(`placement move: ${(e as Error).message}`);
    return;
  }
  const wt = worktrees.find((w) => shortBranch(w.branch) === branch);
  if (wt === undefined) {
    fail(`placement move: no registered worktree for branch '${branch}'`);
    return;
  }
  const src = resolve(wt.path);
  if (src === resolve(config.repoRoot)) {
    fail("cannot move the main worktree");
    return;
  }
  if (wt.locked !== undefined) {
    fail(
      `placement move: worktree ${src} is locked${wt.locked ? ` (${wt.locked})` : ""} — refusing`,
    );
    return;
  }
  const dst = parsed.to !== undefined ? resolve(parsed.to) : resolve(config.treeDir, branch);
  if (dst === src) {
    raw(`placement move: ${branch} already at ${dst} — no-op`);
    return;
  }
  if (existsSync(dst)) {
    fail(`placement move: target already exists: ${dst}`);
    return;
  }
  if (isInside(config.worktreeRoot, src)) {
    fail(
      `placement move: refusing to move the current checkout ${src} (worktreeRoot ${
        resolve(config.worktreeRoot)
      } is inside it) — run from repoRoot/another tree`,
    );
    return;
  }
  raw("placement move advisory (pre-move):");
  raw(`  old path: ${src}`);
  raw(`  new path: ${dst}`);
  raw("  close editors/agent sessions with cwd inside the old path");
  raw("  shells cd'd there will point at the stale path");
  const dirty = gitSyncQuiet(src, "status", "--porcelain");
  const dirtyCount = dirty === "" ? 0 : dirty.split("\n").filter(Boolean).length;
  if (dirtyCount > 0) {
    raw(
      `  dirty worktree: ${dirtyCount} uncommitted entr${
        dirtyCount === 1 ? "y" : "ies"
      } (moved verbatim)`,
    );
  }
  mkdirSync(dirname(dst), { recursive: true });
  try {
    renameSync(src, dst);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") {
      fail(`placement move: rename ${src} -> ${dst} failed: ${(e as Error).message}`);
      return;
    }
    if (!moveCrossDevice(src, dst)) return;
  }
  // Bare `git worktree repair` cannot locate a moved tree (its registered
  // path is stale); repair must be aimed at the new path so git rewrites
  // the admin gitdir back-pointer, then the generic repair pass normalizes.
  const targeted = Bun.spawnSync(["git", "-C", config.repoRoot, "worktree", "repair", dst], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (targeted.exitCode !== 0) {
    fail(
      `placement move: moved to ${dst} but repair failed: ${targeted.stderr.toString().trim()} — remedy: giwt placement repair`,
    );
    return;
  }
  try {
    await repairWorktrees(config);
  } catch (e) {
    fail(
      `placement move: moved to ${dst} but repair failed: ${
        (e as Error).message
      } — remedy: giwt placement repair`,
    );
    return;
  }
  let registered = false;
  try {
    registered = (await getWorktrees(config.repoRoot)).some((w) =>
      resolve(w.path) === dst && shortBranch(w.branch) === branch
    );
  } catch { /* verified below */ }
  if (!registered) {
    fail(
      `placement move: worktree moved to ${dst} but registration stale (no ${branch} worktree at target) — remedy: giwt placement repair`,
    );
    return;
  }
  outcomeLine(true, `placement move ${branch} -> ${dst}`);
}
