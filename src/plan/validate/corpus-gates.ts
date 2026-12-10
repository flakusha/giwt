// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Warn-only corpus gates for the .plan/ validator: unknown-header
 * vocabulary warnings, filename-slug vs H1 vs index title-drift warnings,
 * and a repo-wide caveats-coverage metric. Every finding here is warn-level
 * — none of these checks can fail a run — and the coverage metric always
 * scans the whole corpus (it ignores the diff scope on purpose: caveats
 * coverage is a property of the corpus, not of one diff).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readIndexStore } from "../../tickets/index-store";
import {
  CAVEATS_REQUIRED_TYPES,
  guessType,
  parseCaveatsField,
  parseTicketText,
} from "../../tickets/sync-parse";
import { linesOutsideFences } from "../status-vocab";
import type { Finding } from "./types";

/**
 * Closed header vocabulary for ticket files: the format gate's required
 * markers, the epic gate's markers, the `giwt ticket` template's emitted
 * headers, and the parser-read metadata fields. Hardcoded here, no
 * allow-list file: a new header earns vocabulary status by gaining a
 * reader, and an unknown header is warn-only so experimentation never
 * breaks a gate.
 */
const KNOWN_TICKET_HEADERS: ReadonlySet<string> = new Set(
  [
    "Status",
    "Priority",
    "Effort",
    "Summary",
    "Context",
    "Acceptance Criteria",
    "Epic",
    "Tags",
    "Upstream",
    "Caveats",
    "Scope",
    "Related",
    "Type",
    "Overview",
    "Resolved",
    "Project",
    "Linear-Id",
  ].map((h) => h.toLowerCase()),
);

/** One line-anchored `**Name:**` / `**Name**:` header, colon either side. */
const HEADER_LINE_RE = /^\s*(?:[-*>]\s*)?\*\*\s*([A-Za-z][\w -]*?)\s*:?\s*\*\*\s*:?\s*/;

/** Header-region depth the ticket parser reads (sync-parse slices 30). */
const HEADER_WINDOW_LINES = 30;

/**
 * Minimum shared slug length for the truncation-tolerant title compare:
 * generated slugs clip long titles, so a filename that is a strict prefix
 * of the H1 slug (or vice versa) matches — but a sub-12-char overlap is
 * coincidence, not truncation, and still drifts.
 */
const MIN_SHARED_SLUG_PREFIX = 12;

/** Header names in the ticket header region, fenced code blocks excluded. */
function headerNames(raw: string): string[] {
  const names: string[] = [];
  for (const { line, text } of linesOutsideFences(raw.split("\n"))) {
    if (line >= HEADER_WINDOW_LINES) break;
    const name = HEADER_LINE_RE.exec(text)?.[1]?.trim().replace(/\s+/g, " ");
    if (name !== undefined && name.length > 0) names.push(name);
  }
  return names;
}

/**
 * Warn on `**X:**` headers outside the known vocabulary. Warn-only: the
 * open header set is a feature (freeform `**Status Note:**` annotation),
 * the object form just cannot project what it does not read.
 */
export function checkUnknownHeaders(
  ticketsDir: string,
  include?: (f: string) => boolean,
): Finding[] {
  const findings: Finding[] = [];
  if (!existsSync(ticketsDir)) return findings;
  for (const f of readdirSync(ticketsDir)) {
    if (!f.endsWith(".md")) continue;
    if (include && !include(f)) continue;
    const raw = readFileSync(join(ticketsDir, f), "utf8");
    const unknown = [
      ...new Set(
        headerNames(raw).filter((n) => !KNOWN_TICKET_HEADERS.has(n.toLowerCase())),
      ),
    ].sort();
    for (const name of unknown) {
      findings.push({
        gate: "format",
        level: "warn",
        message: `${f}: unknown header **${name}:** (outside the ticket vocabulary)`,
      });
    }
  }
  return findings;
}

/** Lowercase kebab fold so `Foo Bar!` and `foo-bar` compare equal. */
function slugFold(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Truncation-tolerant slug match: equal, or one side a long shared prefix. */
function slugsMatch(fileSlug: string, titleSlug: string): boolean {
  if (fileSlug === titleSlug) return true;
  const shorter = fileSlug.length <= titleSlug.length ? fileSlug : titleSlug;
  const longer = shorter === fileSlug ? titleSlug : fileSlug;
  return shorter.length >= MIN_SHARED_SLUG_PREFIX && longer.startsWith(shorter);
}

interface IndexTitleEntry {
  title?: unknown;
}

/**
 * Warn when the filename slug, the `# TYPE: title` H1, and the index title
 * disagree. Warn-only: slug truncation and hand-renames are history, not
 * breakage — but an index title the `.md` no longer carries means the
 * read model is lying, and that deserves a line in the report.
 */
export function checkTitleDrift(
  ticketsDir: string,
  include?: (f: string) => boolean,
): Finding[] {
  const findings: Finding[] = [];
  if (!existsSync(ticketsDir)) return findings;
  let indexTitles: Record<string, IndexTitleEntry> = {};
  try {
    // Shared seam: legacy index.json and sharded layouts both merge here;
    // a corrupt/mixed index stays silent (the tickets gate owns health).
    indexTitles = readIndexStore(ticketsDir) as Record<string, IndexTitleEntry>;
  } catch {
    return findings;
  }
  for (const f of readdirSync(ticketsDir)) {
    if (!f.endsWith(".md")) continue;
    if (include && !include(f)) continue;
    const raw = readFileSync(join(ticketsDir, f), "utf8");
    const parsed = parseTicketText({ ticketText: raw, filePath: join(ticketsDir, f) });
    if (!parsed) continue;
    const fileSlug = f
      .replace(/\.md$/, "")
      .replace(/^[A-Z]+-/, "")
      .toLowerCase();
    if (!slugsMatch(fileSlug, slugFold(parsed.title))) {
      findings.push({
        gate: "format",
        level: "warn",
        message: `${f}: filename slug does not match H1 title ("${parsed.title}")`,
      });
    }
    const entry = indexTitles[f.replace(/\.md$/, "").toUpperCase()];
    if (
      entry !== undefined
      && typeof entry.title === "string"
      && entry.title.trim() !== parsed.title.trim()
    ) {
      findings.push({
        gate: "format",
        level: "warn",
        message:
          `${f}: index title differs from H1 title (index: "${entry.title.trim()}" vs H1: "${parsed.title.trim()}")`,
      });
    }
  }
  return findings;
}

/**
 * Repo-wide `% of tickets carrying a **Caveats:** declaration`, always
 * exactly one warn-level finding (never an error: a metric cannot fail).
 * Deliberately scope-blind — coverage is a corpus property, and the
 * diff-scoped caveats gate already covers the per-file enforcement.
 */
export function checkCaveatsCoverage(ticketsDir: string): Finding[] {
  if (!existsSync(ticketsDir)) return [];
  let total = 0;
  let withCaveats = 0;
  let requiredTotal = 0;
  let requiredWithCaveats = 0;
  for (const f of readdirSync(ticketsDir)) {
    if (!f.endsWith(".md")) continue;
    total++;
    const raw = readFileSync(join(ticketsDir, f), "utf8");
    const header = raw.split("\n").slice(0, HEADER_WINDOW_LINES).join("\n");
    const has = parseCaveatsField(header) !== "";
    if (has) withCaveats++;
    if (CAVEATS_REQUIRED_TYPES.includes(guessType(f))) {
      requiredTotal++;
      if (has) requiredWithCaveats++;
    }
  }
  if (total === 0) return [];
  const pct = Math.round((withCaveats / total) * 100);
  return [{
    gate: "format",
    level: "warn",
    message:
      `caveats coverage: ${withCaveats}/${total} tickets (${pct}%) declare **Caveats:** — ${requiredWithCaveats}/${requiredTotal} FEAT/TASK/BUG (repo-wide metric, never fails)`,
  }];
}
