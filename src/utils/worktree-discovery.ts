// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Placement-agnostic worktree discovery shared by the treeDir scanners
 * (cleanup / report / abort / finalize staging prune): worktrees registered
 * outside the configured treeDir (sibling root, absolute path) are invisible
 * to a plain `readdir(treeDir)`, so discovery unions that scan with
 * `git worktree list --porcelain`.
 */

import { existsSync, readdirSync, realpathSync } from "fs";
import { basename, resolve } from "path";
import { type WorktreeConfig } from "./config";
import { gitSyncQuiet } from "./git";

/** Canonical path for dedupe: realpath when it exists, else the resolved path. */
function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Every linked-worktree dir known to this repo: union of (a) directories
 * directly under the configured treeDir (includes unregistered husks a
 * porcelain scan cannot see) and (b) porcelain entries (worktrees registered
 * outside treeDir), deduped by canonical path. The main checkout is excluded.
 * Order: treeDir entries first (directory order), then porcelain-only entries
 * (listing order).
 */
export function discoverWorktreeDirs(config: WorktreeConfig): { name: string; path: string; }[] {
  const byCanonical = new Map<string, { name: string; path: string; }>();
  const add = (path: string): void => {
    const key = canonical(path);
    if (!byCanonical.has(key)) byCanonical.set(key, { name: basename(path), path });
  };
  if (existsSync(config.treeDir)) {
    for (const entry of readdirSync(config.treeDir, { withFileTypes: true })) {
      if (entry.isDirectory()) add(resolve(config.treeDir, entry.name));
    }
  }
  const mainKey = canonical(config.repoRoot);
  for (const line of gitSyncQuiet(config.repoRoot, "worktree", "list", "--porcelain").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("worktree ")) continue;
    const path = trimmed.slice(9);
    if (canonical(path) !== mainKey) add(path);
  }
  return [...byCanonical.values()];
}
