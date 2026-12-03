// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Read-only commit search for `giwt history search <query>`.
 *
 * Three match paths: exact stable patch-id (query is a patch-id, or a commit
 * whose patch-id is looked up), rename-insensitive fingerprint twins, and
 * fuzzy subject text. The commit walk and the fingerprint scan are both
 * capped at maxCommits so an interactive query never scans unbounded history.
 */

import { findAppliedDuplicates } from "../audit/fingerprint";
import { batchPatchIds, historyGit } from "./patch-ids";

export type SearchMatchKind = "patch-id" | "fingerprint" | "subject";

export interface SearchHit {
  sha: string;
  subject: string;
  match: SearchMatchKind;
}

interface LoggedCommit {
  sha: string;
  subject: string;
}

const HEX_ID = /^[0-9a-f]{7,40}$/;
const RANK: Record<SearchMatchKind, number> = { "patch-id": 0, fingerprint: 1, subject: 2 };

function loggedCommits(
  { root, maxCommits }: { root: string; maxCommits: number; },
): LoggedCommit[] {
  const out = historyGit({
    root,
    args: [
      "log",
      "--all",
      "--no-merges",
      `--max-count=${maxCommits}`,
      "--format=%H%x1f%s",
    ],
  }).out;
  const commits: LoggedCommit[] = [];
  for (const line of out.split("\n")) {
    if (line === "") continue;
    const [sha, subject] = line.split("\x1f");
    if (sha === undefined || subject === undefined) continue;
    commits.push({ sha, subject });
  }
  return commits;
}

/** Case-insensitive substring, then word-subsequence, then char-subsequence. */
function fuzzySubject(query: string, subject: string): boolean {
  const needle = query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (needle === "") return false;
  const haystack = subject.toLowerCase();
  if (haystack.includes(needle)) return true;
  const words = needle.split(" ").filter(Boolean);
  if (words.length > 1) return words.every((word) => haystack.includes(word));
  if (needle.length < 4) return false;
  let at = 0;
  for (const char of haystack) {
    if (char === needle[at]) at++;
    if (at === needle.length) return true;
  }
  return false;
}

function resolveCommit({ root, query }: { root: string; query: string; }): string | null {
  const result = historyGit({
    root,
    args: ["rev-parse", "--verify", "--quiet", "--end-of-options", `${query}^{commit}`],
    okCodes: [1],
  });
  return result.code === 0 ? result.out.trim() : null;
}

export function searchHistory({
  repoRoot,
  query,
  maxCommits = 2000,
}: {
  repoRoot: string;
  query: string;
  maxCommits?: number;
}): SearchHit[] {
  const needle = query.trim().toLowerCase();
  const commits = loggedCommits({ root: repoRoot, maxCommits });
  const patchIds = batchPatchIds(repoRoot, commits.map((commit) => commit.sha));
  const bySha = new Map(commits.map((commit) => [commit.sha, commit.subject]));
  const hits = new Map<string, SearchHit>();
  const add = (sha: string, match: SearchMatchKind): void => {
    const subject = bySha.get(sha) ?? sha.slice(0, 12);
    const existing = hits.get(sha);
    if (existing === undefined || RANK[match] < RANK[existing.match]) {
      hits.set(sha, { sha, subject, match });
    }
  };

  if (HEX_ID.test(needle)) {
    for (const commit of commits) {
      const patchId = patchIds.get(commit.sha);
      if (patchId === undefined) continue;
      if (patchId === needle || (needle.length < 40 && patchId.startsWith(needle))) {
        add(commit.sha, "patch-id");
      }
    }
  }

  const revision = resolveCommit({ root: repoRoot, query });
  if (revision !== null) {
    const ownPatchId = batchPatchIds(repoRoot, [revision]).get(revision);
    if (ownPatchId !== undefined) {
      for (const commit of commits) {
        if (patchIds.get(commit.sha) === ownPatchId) add(commit.sha, "patch-id");
      }
    }
    const twins = findAppliedDuplicates({
      repoRoot,
      candidate: revision,
      target: "--all",
      maxCommits,
    });
    for (const twin of twins) add(twin.target, "fingerprint");
  }

  for (const commit of commits) {
    if (fuzzySubject(needle, commit.subject)) add(commit.sha, "subject");
  }
  return [...hits.values()].sort((a, b) =>
    RANK[a.match] - RANK[b.match] || a.sha.localeCompare(b.sha)
  );
}
