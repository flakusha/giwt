// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Opt-in cross-repo fingerprint ledger. Records are path-free by
 * construction: a sha256 over the sorted `kind:blob` pairs of a commit's
 * rename-normalized fingerprint. No commit paths, diffs, or blob contents
 * ever enter the ledger (or another repo). The ledger is one append-only
 * JSONL file under the shared intercom state root, keyed by project.
 */

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FingerprintEntry } from "../audit/diff-tree";
import { commitFingerprint } from "../audit/fingerprint";
import { projectIdentity } from "../intercom/ids";
import { intercomStateRoot } from "../intercom/store";
import { gitSyncQuiet } from "../utils/git";

export const LEDGER_FILE = "fingerprint-ledger.jsonl";
const MAX_COMMITS = 2000;

export interface LedgerRecord {
  v: 1;
  project: string;
  sha: string;
  hash: string;
}

export interface CrossRepoMatch {
  /** Commit in the other project's ledger. */
  sha: string;
  project: string;
  hash: string;
  /** Local commit with the same fingerprint. */
  localSha: string;
}

export function ledgerPath(): string {
  return join(intercomStateRoot(), LEDGER_FILE);
}

/** Path-free hash of a fingerprint: sorted (kind, blob) pairs only. */
export function fingerprintHash(entries: readonly FingerprintEntry[]): string {
  const pairs = entries.map((e) => `${e.kind}:${e.blob}`).sort();
  return createHash("sha256").update(pairs.join("\n")).digest("hex");
}

/** Tolerate a torn last line and unknown schema versions — skip them. */
export function readLedger(path: string): LedgerRecord[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: LedgerRecord[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    try {
      const rec: unknown = JSON.parse(line);
      if (typeof rec !== "object" || rec === null) continue;
      const r = rec as Partial<LedgerRecord>;
      if (
        r.v === 1 && typeof r.project === "string" && typeof r.sha === "string"
        && typeof r.hash === "string"
      ) {
        out.push({ v: 1, project: r.project, sha: r.sha, hash: r.hash });
      }
    } catch {
      // Partial tail or unrelated line — never fail a read-only report.
    }
  }
  return out;
}

function revList(repoRoot: string, maxCommits: number): string[] {
  return gitSyncQuiet(repoRoot, "rev-list", "--no-merges", `--max-count=${maxCommits}`, "HEAD")
    .split("\n")
    .filter((sha) => sha !== "");
}

export interface RecordOptions {
  repoRoot: string;
  /** Explicit path for hermetic tests; defaults to the intercom state root. */
  path?: string;
  /** Explicit project key; defaults to the repo's intercom identity. */
  project?: string;
  enabled: boolean;
  maxCommits?: number;
}

/**
 * Append one hash per unseen commit when opted in; a no-op otherwise.
 * Returns the number of records appended.
 */
export function recordFingerprints(opts: RecordOptions): number {
  if (!opts.enabled) return 0;
  const path = opts.path ?? ledgerPath();
  const project = opts.project ?? projectIdentity(opts.repoRoot).key;
  const seen = new Set(
    readLedger(path).filter((r) => r.project === project).map((r) => `${r.sha}:${r.hash}`),
  );
  const added: LedgerRecord[] = [];
  for (const sha of revList(opts.repoRoot, opts.maxCommits ?? MAX_COMMITS)) {
    const hash = fingerprintHash(
      commitFingerprint({ repoRoot: opts.repoRoot, revision: sha })
        .entries,
    );
    if (hash.length === 0 || seen.has(`${sha}:${hash}`)) continue;
    seen.add(`${sha}:${hash}`);
    added.push({ v: 1, project, sha, hash });
  }
  if (added.length > 0) {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, added.map((rec) => JSON.stringify(rec)).join("\n") + "\n");
  }
  return added.length;
}

export interface AcrossOptions {
  repoRoot: string;
  /** Other checkout whose project key owns the fingerprints to look for. */
  acrossDir: string;
  path?: string;
  maxCommits?: number;
}

/**
 * Read-only: local commits whose hash exists under another project's key.
 * Ledger entries from this project never count as cross-repo matches.
 */
export function crossRepoMatches(opts: AcrossOptions): CrossRepoMatch[] {
  const project = projectIdentity(opts.repoRoot).key;
  const other = projectIdentity(opts.acrossDir).key;
  const byHash = new Map<string, string>();
  for (const sha of revList(opts.repoRoot, opts.maxCommits ?? MAX_COMMITS)) {
    const hash = fingerprintHash(
      commitFingerprint({ repoRoot: opts.repoRoot, revision: sha })
        .entries,
    );
    if (hash.length > 0 && !byHash.has(hash)) byHash.set(hash, sha);
  }
  const matches: CrossRepoMatch[] = [];
  const seen = new Set<string>();
  for (const rec of readLedger(opts.path ?? ledgerPath())) {
    if (rec.project !== other || rec.project === project) continue;
    const localSha = byHash.get(rec.hash);
    if (localSha === undefined) continue;
    const key = `${rec.project}:${rec.sha}:${localSha}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({ sha: rec.sha, project: rec.project, hash: rec.hash, localSha });
  }
  return matches;
}
