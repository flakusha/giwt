// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Commit-set diff for `giwt history compare` / `giwt compare`: group each
 * ref's commits by stable patch-id, then report the keys present on only one
 * side. A cherry-pick is the same key as its source even when its sha and
 * subject differ. Empty commits (no patch-id) keep their sha as a unique key.
 * Read-only; each ref walk is capped at maxCommits.
 */

import { batchPatchIds, historyGit } from "./patch-ids";

export interface ComparedCommit {
  sha: string;
  subject: string;
}

export interface CommitSetDiff {
  aOnly: ComparedCommit[];
  bOnly: ComparedCommit[];
}

function commitsOf({ root, ref, maxCommits }: {
  root: string;
  ref: string;
  maxCommits: number;
}): Map<string, ComparedCommit> {
  const out = historyGit({
    root,
    args: [
      "log",
      "--no-merges",
      `--max-count=${maxCommits}`,
      "--format=%H%x1f%s",
      "--end-of-options",
      ref,
    ],
  }).out;
  const commits: ComparedCommit[] = [];
  for (const line of out.split("\n")) {
    if (line === "") continue;
    const [sha, subject] = line.split("\x1f");
    if (sha === undefined || subject === undefined) continue;
    commits.push({ sha, subject });
  }
  const patchIds = batchPatchIds(root, commits.map((commit) => commit.sha));
  const byPatchId = new Map<string, ComparedCommit>();
  for (const commit of commits) {
    const key = patchIds.get(commit.sha) ?? `empty:${commit.sha}`;
    if (!byPatchId.has(key)) byPatchId.set(key, commit);
  }
  return byPatchId;
}

export function compareCommitSets({
  repoRoot,
  refA,
  refB,
  maxCommits = 2000,
}: {
  repoRoot: string;
  refA: string;
  refB: string;
  maxCommits?: number;
}): CommitSetDiff {
  const left = commitsOf({ root: repoRoot, ref: refA, maxCommits });
  const right = commitsOf({ root: repoRoot, ref: refB, maxCommits });
  const bySha = (a: ComparedCommit, b: ComparedCommit) => a.sha.localeCompare(b.sha);
  return {
    aOnly: [...left].filter(([key]) => !right.has(key)).map(([, commit]) => commit).sort(bySha),
    bOnly: [...right].filter(([key]) => !left.has(key)).map(([, commit]) => commit).sort(bySha),
  };
}
