// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Lossless ticket document ⇄ object conversion (TASK-object-to-md-…).
 *
 * The index parser (sync-parse.ts) flattens a .md to a few index fields; that
 * object cannot regenerate the document — body prose, section order, Caveats,
 * Upstream, Related, Resolved, SPDX and provenance all disappear. This module
 * is the missing direction: parseTicketDocument keeps EVERY source line in a
 * structured object (preamble / heading / bold fields / body), and
 * serializeTicketDocument rebuilds the exact bytes. A JSON document object is
 * therefore a portable interchange form: md → object → md is a fixed point.
 *
 * ticketDocumentFromEntry bridges the index form too: an IndexEntry plus body
 * prose yields a canonical ticket document object that the same serializer
 * renders to .md.
 */

import { linesOutsideFences } from "../plan/status-vocab";
import { vocabStatusTarget } from "./sync-parse";
import type { IndexEntry } from "./sync-ticket-types";

/** One bold field line, with its source line index and raw spelling retained. */
export interface TicketField {
  name: string;
  value: string;
  index: number;
  raw: string;
}

/**
 * Structured, byte-lossless representation of a ticket .md document.
 *
 * `lines` is the source of truth for serialization (hence byte-for-byte
 * roundtrips); `fields` is a fence-aware semantic view over the same lines so
 * Caveats, Resolved, Upstream, Related and late metadata survive in the
 * object form without changing a single byte on rewrite.
 */
export interface TicketDocument {
  lines: string[];
  /** Verbatim H1 line; "" when the source has none. */
  heading: string;
  type: string;
  title: string;
  fields: TicketField[];
  /** Whether the source ended with a line break. */
  trailingNewline: boolean;
}

/** Bold field line: colon inside or outside the bold, optional list/quote prefix. */
const FIELD_LINE = /^\s*(?:[-*>]\s*)?\*\*(?<name>[^*:]+?):?\*\*\s*:?\s*(?<value>.*)$/;
const HEADING_RE = /^#\s+(TASK|FEAT|BUG|FIX|EPIC|SOL|INFRA|TEST|PERF|WIRE|IMPROVE):\s*(.*)$/i;

/** Parse ticket markdown into a lossless document object. */
export function parseTicketDocument(text: string): TicketDocument {
  const lines = text.split("\n");
  const trailingNewline = text.endsWith("\n");
  if (trailingNewline) lines.pop();

  const outside = linesOutsideFences(lines);
  const headingLine = outside.find(({ text: line }) => HEADING_RE.test(line));
  const heading = headingLine?.text ?? "";
  const headingMatch = HEADING_RE.exec(heading);
  const fields: TicketField[] = [];
  for (const { line, text: source } of outside) {
    const groups = FIELD_LINE.exec(source)?.groups;
    if (groups?.["name"] === undefined) continue;
    fields.push({
      name: groups["name"]!.trim(),
      value: (groups["value"] ?? "").trim(),
      index: line,
      raw: source,
    });
  }

  return {
    lines,
    heading,
    type: headingMatch?.[1]?.toUpperCase() ?? "TASK",
    title: (headingMatch?.[2] ?? heading.replace(/^#\s+/, "")).trim(),
    fields,
    trailingNewline,
  };
}

/** Rebuild ticket markdown from a document object — inverse of the parser. */
export function serializeTicketDocument(doc: TicketDocument): string {
  return doc.lines.join("\n") + (doc.trailingNewline ? "\n" : "");
}

/** First value of one bold field (case-insensitive), or undefined. */
export function documentFieldValue(doc: TicketDocument, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const field of doc.fields) {
    if (field.name.toLowerCase() === wanted) return field.value;
  }
  return undefined;
}

/** Fields an index entry can supply; everything else stays in the body. */
export type TicketEntryLike = Pick<
  IndexEntry,
  "type" | "title" | "status" | "priority" | "epic" | "project" | "tags" | "git_issue"
>;

/** Build a canonical document object from an index entry (object → md path). */
export function ticketDocumentFromEntry({
  entry,
  body = "",
}: {
  entry: TicketEntryLike;
  body?: string;
}): TicketDocument {
  const heading = `# ${entry.type}: ${entry.title}`;
  const lines = [heading];
  const fields: TicketField[] = [];
  const add = (name: string, value: string | undefined) => {
    const v = value?.trim() ?? "";
    if (v === "") return;
    const raw = `**${name}:** ${v}`;
    fields.push({ name, value: v, index: lines.length, raw });
    lines.push(raw);
  };

  add("Status", vocabStatusTarget(entry.status ?? "open"));
  add("Priority", entry.priority);
  add("Epic", entry.epic);
  add("Project", entry.project);
  if (entry.tags.length > 0) add("Tags", entry.tags.join(", "));
  const prose = body.replace(/\n+$/, "");
  lines.push(
    "",
    "**Summary:**",
    "",
    ...(prose.trim() === "" ? ["No description provided."] : prose.split("\n")),
    // parseTicketText matches the plain appended form, not a bold field.
    ...(entry.git_issue ? ["", `git issue: ${entry.git_issue}`] : []),
  );
  return {
    lines,
    heading,
    type: entry.type,
    title: entry.title,
    fields,
    trailingNewline: true,
  };
}
