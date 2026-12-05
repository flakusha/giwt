// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

// ── Ticket .md parsing ────────────────────────────────────────

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { linesOutsideFences, resolveStatus } from "../plan/status-vocab";
import { normalizeStatus } from "./sync-normalize";
import type { TicketFile } from "./sync-ticket-types";

/**
 * One `**Status:**` / `**Status**:` line (colon inside or outside the bold;
 * `status = value` and list/quote prefixes accepted). Mirrors omp-plugins
 * find-work's STATUS_LINE_RE so giwt's index and /find-work's roster
 * classify the same files — including dual-status reconciliation stubs.
 */
export const STATUS_LINE_RE =
  /^\s*(?:[-*>]\s*)?(?:\*\*)?\s*status\s*(?:\*\*)?\s*[:=]\s*(?:\*\*)?\s*(.+?)\s*(?:\*\*)?\s*$/i;
/**
 * Parse a ticket .md file into a TicketFile.
 *
 * Metadata fields (**Status:**, **Priority:**, **Epic:**, **Tags:**, **Upstream:**) are
 * matched LINE-ANCHORED (optional list/quote prefix, bold field name with the
 * colon inside or outside the bold) over the header region (first 30 lines),
 * FIRST match wins — so body prose that re-spells a field (a Context
 * paragraph echoing `**Tags:** …` mid-sentence or as a later standalone
 * line) can never pollute index fields, while a metadata block that drifted
 * toward the end of the header region still parses. The git-issue reference
 * is matched against the whole file: applyFixes appends it at the end of
 * the file, beyond the header region.
 */
export function parseTicketFile(filePath: string, source?: string): TicketFile | null {
  try {
    return parseTicketText({
      ticketText: readFileSync(filePath, "utf8"),
      filePath,
      ...(source !== undefined ? { source } : {}),
    });
  } catch {
    return null;
  }
}

/** Options for {@link parseTicketText}. */
export interface ParseTicketTextOpts {
  ticketText: string;
  filePath: string;
  source?: string;
}

/**
 * Parse ticket text (same contract as {@link parseTicketFile}, but on an
 * in-memory string) — lets the rebase conflict resolver parse conflict
 * stages without materializing temp files.
 */
export function parseTicketText(
  { ticketText, filePath, source }: ParseTicketTextOpts,
): TicketFile | null {
  try {
    const lines = ticketText.split("\n").slice(0, 30); // header region only
    const header = lines.join("\n");

    const filename = basename(filePath);

    // Extract title from first heading
    const titleMatch = lines.find((l) => l.startsWith("# "));
    const title = titleMatch?.replace(
      /^#\s+(?:TASK|FEAT|BUG|FIX|EPIC|SOL|INFRA|TEST|PERF|WIRE|IMPROVE):\s*/i,
      "",
    ).trim()
      ?? filename.replace(/\.md$/, "");

    // Extract metadata fields — LINE-ANCHORED, first match wins, over the
    // 30-line header region (see fieldLine). Prose that merely re-spells a
    // field mid-sentence or as a later paragraph line can never beat the
    // real block directly under the title, while a block that drifted
    // toward the end of the header region still parses.
    const priority = fieldLine(lines, "Priority");
    const upstream = fieldLine(lines, "Upstream");
    const epic = parseEpicField(header);
    const project = parseProjectField(header);
    const tags = parseTagsField(header);
    const linearId = fieldLine(lines, "Linear-Id")?.trim() ?? "";

    // Extract type from heading
    const typeMatch = titleMatch?.match(
      /^#\s+(TASK|FEAT|BUG|FIX|EPIC|SOL|INFRA|TEST|PERF|WIRE|IMPROVE)/i,
    );
    const type = typeMatch?.[1]?.toUpperCase() ?? guessType(filename);

    // Extract git issue reference (e.g. "git issue: abc1234" or "Issue: abc1234")
    const gitIssueMatch = ticketText.match(/(?:git.?issue|issue):\s*([a-f0-9]{7,})/i);

    // Normalize status — mirror omp-plugins find-work's planFileTicket
    // (BUG-parseticketfile-vs-omp-roster-divergence-on-dual-status-tick):
    // reconciled tickets can carry multiple status lines (legacy
    // `**Status:** Not Started → closed (duplicate)` + follow-up
    // `**Status**: duplicate-of-…`); ANY done-class line closes the ticket.
    // When none is done-class the FIRST line wins, preserving
    // in_progress/draft detection from the primary Status.
    const statusValues = linesOutsideFences(lines)
      .map(({ text }) => STATUS_LINE_RE.exec(text)?.[1]?.trim() ?? "")
      .filter((v) => v.length > 0);
    const rawStatus = statusValues[0] ?? "undefined";
    const status = statusValues.some((v) => normalizeStatus(v) === "done")
      ? "done"
      : normalizeStatus(rawStatus);

    return {
      path: filePath,
      filename,
      title,
      status,
      statusValues,
      type,
      priority: priority?.trim() ?? "medium",
      epic,
      project,
      tags,
      linearId,
      upstream: upstream?.trim() ?? "",
      hash: gitIssueMatch?.[1] ?? null,
      gitIssue: gitIssueMatch?.[1] ?? null,
      source: source ?? filePath,
    };
  } catch {
    return null;
  }
}

/**
 * One line-anchored metadata field line: optional list/quote prefix, bold
 * field name with the colon inside or outside the bold (list items and
 * quote prefixes accepted, mirroring STATUS_LINE_RE). Returns the first
 * matching line's value, or undefined — scanning is TOP-DOWN so the real
 * metadata block (directly under the title) always wins over later body
 * prose that merely re-spells a field, and a block that drifted past the
 * caller's old header slice still parses when the caller feeds whole-file
 * lines.
 */
function fieldLine(lines: string[], name: string): string | undefined {
  const re = new RegExp(
    `^\\s*(?:[-*>]\\s*)?\\*\\*\\s*${name}\\s*:?\\s*\\*\\*\\s*:?\\s*(.+?)\\s*(?:\\*\\*)?\\s*$`,
    "i",
  );
  for (const line of lines) {
    const m = re.exec(line);
    if (m) return m[1];
  }
  return undefined;
}

/**
 * Tags from one header region blob — the single field parser every consumer
 * (parseTicketText, plan metadata projection, plan report) shares: the FIRST
 * line-anchored `**Tags:**` match (see {@link fieldLine}), comma-split, each
 * token adornment-stripped via normalizeTagToken.
 */
export function parseTagsField(header: string): string[] {
  const tags = fieldLine(header.split("\n"), "Tags");
  return tags?.split(",").map(normalizeTagToken).filter(Boolean) ?? [];
}

/**
 * Epic from one header region blob — the single shared parser: the FIRST
 * line-anchored `**Epic:**` match (see {@link fieldLine}), trimmed.
 */
export function parseEpicField(header: string): string {
  return fieldLine(header.split("\n"), "Epic")?.trim() ?? "";
}

/**
 * Project from one header region blob — the single shared parser: the FIRST
 * line-anchored `**Project:**` match (see {@link fieldLine}), trimmed. Both
 * colon spellings parse (`**Project:**` canonical, `**Project**:` outside
 * the bold), mirroring Epic.
 */
export function parseProjectField(header: string): string {
  return fieldLine(header.split("\n"), "Project")?.trim() ?? "";
}

/**
 * Ticket types whose `giwt ticket` template carries a required
 * `**Caveats:**` field (FEAT-ticket-template-requires-possible-caveats-…):
 * the implementation-hazard checklist the plan validate format gate
 * enforces on diff-scoped (new/changed) tickets.
 */
export const CAVEATS_REQUIRED_TYPES: readonly string[] = ["FEAT", "TASK", "BUG"];

/** The standard caveat checklist seeded into new FEAT/TASK/BUG tickets. */
export const CAVEATS_CHECKLIST =
  "TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, "
  + "partial failure, rollback, stale state, data races, idempotency, observability";

/**
 * Caveats from one header region blob — the single shared parser: the FIRST
 * line-anchored `**Caveats:**` match (see {@link fieldLine}), trimmed.
 * Returns "" when the field is absent or carries no value; the plan validate
 * format gate rejects an empty field on diff-scoped FEAT/TASK/BUG tickets.
 */
export function parseCaveatsField(header: string): string {
  return fieldLine(header.split("\n"), "Caveats")?.trim() ?? "";
}

/**
 * Normalize one comma-split **Tags:** token: strip surrounding bracket,
 * quote, and backtick adornments — JSON-array-style headers like
 * `**Tags:** [check, "inference", `worktree`]` must yield clean tags, not
 * ghost `[check` / `inference]` / backticked rows in the feature matrix.
 * Adornment-only tokens (`[]`, `""`) collapse to "" and drop out at the
 * caller's `filter(Boolean)`. Looping (instead of one strip) handles
 * adornments separated from the value by spaces: `[ "a" ]` → `a`.
 */
function normalizeTagToken(token: string): string {
  let t = token.trim();
  for (let prev = ""; prev !== t;) {
    prev = t;
    t = t.replace(/^[[\]"'`]+/, "").replace(/[[\]"'`]+$/, "").trim();
  }
  return t;
}

/**
 * Ticket type guessed from the filename prefix (`BUG-…` → `BUG`), shared by
 * the header parser and the plan validate caveats gate; unknown prefixes
 * default to TASK, exactly as parseTicketText does.
 */
export function guessType(filename: string): string {
  const prefix = filename.split("-")[0]?.toUpperCase();
  if (
    ["TASK", "FEAT", "BUG", "FIX", "EPIC", "SOL", "INFRA", "TEST", "PERF", "WIRE", "IMPROVE"]
      .includes(prefix ?? "")
  ) {
    return prefix!;
  }
  return "TASK";
}

/**
 * Map a raw git/index status value to a plan-vocabulary term for .md
 * Status-line rewrites. Both fix writers (statusMismatches, mdStatusStale)
 * share this single mapping so a binary mirror value ("open"/"done") can
 * never leak into a .md and re-break `plan validate`'s status-vocab gate.
 * Unresolvable freeform values pass through untouched (reclassify-nothing).
 */
export function vocabStatusTarget(status: string): string {
  const r = resolveStatus(status, {});
  return r.action === "invalid" ? status : r.value;
}
