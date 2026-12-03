// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Canonical index.json persistence (461e906): the target branch stays the
 * single source of truth and index.json is regenerated there post-merge.
 * In a linked worktree the write is skipped — a worktree-local index.json
 * would otherwise be `git add -A`-ed onto the feature branch and conflict
 * at merge time.
 */

import { writeIndexStore } from "./index-store";

/** Options for {@link persistIndexCanonical}. */
export interface PersistIndexCanonicalOpts {
  repoRoot: string;
  indexPath: string;
  sorted: unknown;
}

/**
 * Write the sorted index atomically at the main checkout, or skip with an
 * info log inside a linked worktree.
 */
export function persistIndexCanonical(
  { repoRoot, indexPath, sorted }: PersistIndexCanonicalOpts,
): void {
  // The seam owns atomic bytes, layout preservation, integrity metadata,
  // and the linked-worktree deferral.
  writeIndexStore({
    repoRoot,
    indexPath,
    sorted: sorted as Record<string, unknown>,
  });
}
