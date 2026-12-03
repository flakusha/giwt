// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Status-related fix passes for the ticket-index sync: index status
 * backfill, index↔git status mismatch, index lagging an appended .md
 * done-marker, and .md Status-line rewrite. Call order is owned by
 * `applyFixes` (sync-fixes.ts).
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { scanHeaderStatusLines } from "../plan/status-vocab";
import { isolatedGitEnv } from "../utils/git";
import { appendRegistryDoneProvenance } from "./sync-md";
import { normalizeStatus } from "./sync-normalize";
import { vocabStatusTarget } from "./sync-parse";
import type { GitIssue, IndexEntry, SyncReport, TicketFile } from "./sync-ticket-types";

// Prefix half of status-vocab's STATUS_LINE_PARTS_RE — locating the value
// span with it lets a rewrite replace only that span and keep every
// decoration byte (list/quote prefix, bold markers, suffix) verbatim.
const STATUS_PREFIX_RE = /^\s*(?:[-*>]\s*)?(?:\*\*)?\s*status\s*(?:\*\*)?\s*[:=]\s*(?:\*\*)?\s*/i;

/** `duplicate`-class values are the reconciliation done-marker convention
 * (mirrors status-vocab's DUPLICATE_RE): a `duplicate-of-<extid>` header
 * line is a done marker, not a status to rewrite — rewriting it to `Done`
 * would destroy the duplicate pointer. */
const DUPLICATE_VALUE_RE = /\bduplicate([- ]of)?\b/i;

/** True when a header Status value is a duplicate-class done marker
 * (bare `duplicate` or `duplicate-of-*`).
 *
 * Both conditions matter:
 *  - the word-boundary form matches normalizeStatus's done-class rule for
 *    the duplicate class (the SAME rule that decides whether the file
 *    counts as done), and
 *  - normalizeStatus must agree the value is done: it checks the
 *    negative/partial branches FIRST, so `not-yet-implemented duplicate`
 *    classifies as open and `partial duplicate` as in_progress. Skipping
 *    such a line would leave the file non-done and make the md-drift
 *    fixer re-fire on every run — never converging. */
function isDuplicateStatusValue(value: string): boolean {
  const bare = value.trim();
  if (!DUPLICATE_VALUE_RE.test(bare)) return false;
  return normalizeStatus(bare) === "done";
}

/** Rewrite every header-region Status line to `target`, leaving the rest of
 * the file untouched: the first 30 lines only, fenced blocks skipped — the
 * exact region scanHeaderStatusLines/parseTicketFile read. Every header line
 * is rewritten (appended done-marker convention: any done-class line closes
 * the ticket), and only the value span changes. Duplicate-class Status lines
 * are skipped — they are done markers, not statuses to rewrite. */
function rewriteHeaderStatusLines(tfPath: string, target: string): void {
  const lines = readFileSync(tfPath, "utf8").split("\n");
  for (const { line, value } of scanHeaderStatusLines(tfPath)) {
    const current = lines[line];
    if (current === undefined) continue;
    // A duplicate-class Status line is a done-marker, not a status — never
    // clobber it to the target status.
    if (isDuplicateStatusValue(value)) continue;
    const prefix = STATUS_PREFIX_RE.exec(current);
    if (prefix === null) continue;
    const start = prefix[0].length;
    // scanHeaderStatusLines may leave a value's opening `**` inside its
    // value span; keep it as decoration instead of dropping it.
    const bold = /^\*\*/.exec(value)?.[0] ?? "";
    lines[line] = `${current.slice(0, start)}${bold}${target}${
      current.slice(start + value.length)
    }`;
  }
  writeFileSync(tfPath, lines.join("\n"));
}

/** Backfill ticket `status` from the on-disk .md (Status: <state>) into
 * index entries that have none. Existing index entries are NEVER
 * overwritten here — once a status has been set (by this pass, by the
 * statusMismatches fix below, or by hand), the index is treated as
 * authoritative. This keeps the backfill idempotent and prevents
 * oscillation with the statusMismatches fix when the .md status text
 * uses a form `normalizeStatus` cannot reduce (e.g. "📝 Draft"
 * normalizes to "draft" while git is "done"). The 186 stale-open
 * bookkeeping gaps this unblocks are auto-corrected by the
 * statusMismatches pass once the index has a normalized status to
 * compare against. Scoped runs (diffBase) skip out-of-scope entries
 * entirely — a fix pass never exceeds its report's scope. */
// oxlint-disable-next-line giwt-style/options-object-params -- AGENTS.md grandfathered positional API
export function backfillStatuses(
  fixed: Record<string, IndexEntry>,
  report: SyncReport,
  ticketFiles: TicketFile[],
  scope?: Set<string>,
): void {
  for (const tf of ticketFiles) {
    const extid = tf.filename.replace(/\.md$/, "").toUpperCase();
    if (scope && !scope.has(extid)) continue;
    const cur = fixed[extid];
    if (!cur) continue;
    if (cur.status !== undefined) continue;
    fixed[extid] = { ...cur, status: normalizeStatus(tf.status) };
    report.fixesApplied.push(
      `${extid}: backfilled status (was undefined) → "${normalizeStatus(tf.status)}"`,
    );
  }
}

interface FixStatusMismatchesOpts {
  fixed: Record<string, IndexEntry>;
  report: SyncReport;
  fileByExtid: Map<string, TicketFile>;
  repoRoot: string;
}
/** Converge index status with the git-issue state in one pass: rewrite the
 * .md Status line too, so the post-fix re-scan does not re-surface it as a
 * new .md-status fix. Route the raw git state through the shared vocabulary
 * mapping — the .md carries plan-vocab terms, the index keeps the raw value. */
export function fixStatusMismatches({
  fixed,
  report,
  fileByExtid,
  repoRoot,
}: FixStatusMismatchesOpts): void {
  for (const mismatch of report.statusMismatches) {
    const cur = fixed[mismatch.extid];
    if (cur) {
      fixed[mismatch.extid] = {
        ...cur,
        status: mismatch.gitStatus,
      };
      report.fixesApplied.push(
        `${mismatch.extid}: status ${mismatch.indexStatus} → ${mismatch.gitStatus}`,
      );
      const tf = fileByExtid.get(mismatch.extid);
      if (tf) {
        try {
          rewriteHeaderStatusLines(tf.path, vocabStatusTarget(mismatch.gitStatus));
          // Same provenance contract as the mdStatusStale writer below:
          // a .md flipped to Done from registry state carries the close
          // evidence, never a bare Done.
          if (normalizeStatus(mismatch.gitStatus) === "done") {
            appendRegistryDoneProvenance({ tfPath: tf.path, repoRoot, hash: cur.hash });
          }
        } catch {
          // non-fatal: index entry already corrected; .md fixed next run
        }
      }
    }
  }
}

interface FixIndexStatusStaleOpts {
  fixed: Record<string, IndexEntry>;
  report: SyncReport;
  gitIssues: Map<string, GitIssue>;
  repoRoot: string;
}
/** Fix lagging index entries outranked by an appended .md done-marker
 * (reconciler convention: a later Status line is the newer state).
 * Flip the index to done and close the linked open issue in the same
 * pass — reconcile ran before the flip, so deferring to the
 * staleOpenGitIssues pass would burn an extra run. */
export function fixIndexStatusStale({
  fixed,
  report,
  gitIssues,
  repoRoot,
}: FixIndexStatusStaleOpts): void {
  for (const m of report.indexStatusStale) {
    const cur = fixed[m.extid];
    if (!cur) continue;
    fixed[m.extid] = { ...cur, status: "done" };
    report.fixesApplied.push(
      `${m.extid}: index status ${m.indexStatus} → done (appended .md marker)`,
    );
    if (cur.git_issue && gitIssues.get(cur.git_issue)?.status === "open") {
      try {
        execFileSync(
          "git",
          [
            "issue",
            "state",
            cur.git_issue,
            "--close",
            "-m",
            `Auto-closed: appended .md marker marks ${m.extid} done`,
          ],
          { timeout: 10_000, cwd: repoRoot, env: isolatedGitEnv() },
        );
        report.fixesApplied.push(`${m.extid}: closed git issue ${cur.git_issue}`);
      } catch {
        // non-fatal: the next run's staleOpenGitIssues pass closes it
      }
    }
  }
}

interface FixMdStatusStaleOpts {
  fixed: Record<string, IndexEntry>;
  report: SyncReport;
  fileByExtid: Map<string, TicketFile>;
  repoRoot: string;
}
/** .md Status drift: rewrite EVERY header Status line to the
 * authoritative index done-state in plan-vocabulary canonical form
 * ("Done"). The index mirrors binary git-issue state (open/done); the
 * classification (sync-ticket §11) only routes index-done/.md-not-done
 * here, but the vocabulary mapping stays explicit so a raw mirror value
 * can never leak into a .md and re-break `plan validate`'s status-vocab
 * gate. Rewriting every line (not just the first) keeps an appended
 * line from re-diverging the any-done aggregate on the next scan.
 * Duplicate-class lines are the one exception — they are done markers,
 * not statuses, and rewriting them destroys the duplicate pointer. */
export function fixMdStatusStale({
  fixed,
  report,
  fileByExtid,
  repoRoot,
}: FixMdStatusStaleOpts): void {
  for (const ms of report.mdStatusStale) {
    const tf = fileByExtid.get(ms.extid);
    if (!tf) continue;
    try {
      const target = vocabStatusTarget(ms.indexStatus);
      rewriteHeaderStatusLines(tf.path, target);
      report.fixesApplied.push(
        `${ms.extid}: .md status ${ms.mdStatus} → ${target}`,
      );
      // Provenance for registry-driven Done stamps
      // (BUG-sync-fix-stamps-ticket-done-without-provenance): a Done the
      // sync itself derives from the shared registry carries the close
      // evidence in the .md — never a bare Done.
      if (normalizeStatus(target) === "done") {
        try {
          appendRegistryDoneProvenance({ tfPath: tf.path, repoRoot, hash: fixed[ms.extid]?.hash });
        } catch {
          // non-fatal: the status stamp itself already landed
        }
      }
    } catch (e) {
      report.fixesApplied.push(
        `${ms.extid}: FAILED to rewrite .md status: ${
          e instanceof Error ? e.message.split("\n")[0] : String(e)
        }`,
      );
    }
  }
}
