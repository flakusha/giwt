// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

// size-allow: 300
/**
 * Feature matrix — deterministic projection of the ticket index.
 *
 * buildMatrix() is pure (no fs): tags/epics become rows, normalizeStatus
 * buckets become columns, cells are counts. The markdown renderer is pure
 * too — no timestamps — so freshness is exact string equality, identical
 * to the epics-doc gate precedent. Freeform statuses land in `other`,
 * never coerced; untagged/unbound/unprojected tickets surface as visible
 * synthetic rows, never silently dropped. See ticket
 * FEAT-feature-matrix-generation-from-ticket-index.
 *
 * FORMAT MARKER: every rendered file carries
 * `<!-- feature-matrix format: N -->` after the do-not-edit line. N bumps
 * whenever the renderer's output shape changes (N=2 added the `byProject`
 * axis). The freshness gate compares bytes, so an older marker simply
 * mismatches the fresh render and is reported stale — the marker makes that
 * diagnosis explicit and greppable, not parsed.
 */

import { existsSync, writeFileSync } from "node:fs";
import { indexArtifactPaths, readIndexStore, ticketsDirOf } from "../tickets/index-store";
import { type IndexEntry, normalizeStatus } from "../tickets/sync-ticket";
import { generatedHeader } from "../utils/reuse-toml";

export interface MatrixStatuses {
  done: number;
  in_progress: number;
  open: number;
  draft: number;
  cancelled: number;
  other: number;
}

export interface MatrixRow {
  key: string;
  total: number;
  statuses: MatrixStatuses;
  tickets: string[];
}

export interface FeatureMatrix {
  total: number;
  byTag: MatrixRow[];
  byEpic: MatrixRow[];
  byProject: MatrixRow[];
  untagged: number;
  unbound: number;
  unprojected: number;
}

/** Normalized status buckets in fixed column order; anything else is `other`. */
const STATUS_COLUMNS = ["done", "in_progress", "open", "draft", "cancelled", "other"] as const;

type StatusBucket = (typeof STATUS_COLUMNS)[number];

const UNTAGGED = "(untagged)";
const UNBOUND = "(unbound)";
/** Synthetic row for entries with no `**Project:**` (empty/absent project). */
const UNPROJECTED = "(unprojected)";

function emptyStatuses(): MatrixStatuses {
  return { done: 0, in_progress: 0, open: 0, draft: 0, cancelled: 0, other: 0 };
}

/** One of the STATUS_COLUMNS, or "other" for freeform passthrough values. */
function bucketOf(status: string | undefined): StatusBucket {
  const s = normalizeStatus(status ?? "undefined");
  return ((STATUS_COLUMNS as readonly string[]).includes(s) ? s : "other") as StatusBucket;
}

function rowFor(map: Map<string, MatrixRow>, key: string): MatrixRow {
  let row = map.get(key);
  if (!row) {
    row = { key, total: 0, statuses: emptyStatuses(), tickets: [] };
    map.set(key, row);
  }
  return row;
}

interface CreditOpts {
  row: MatrixRow;
  extid: string;
  bucket: StatusBucket;
}

function credit({ row, extid, bucket }: CreditOpts): void {
  row.total++;
  row.statuses[bucket]++;
  row.tickets.push(extid);
}

/** localeCompare sort with the synthetic row forced last. */
function sortRows(map: Map<string, MatrixRow>, synthetic: string): MatrixRow[] {
  return [...map.values()].sort((a, b) => {
    if (a.key === synthetic) return 1;
    if (b.key === synthetic) return -1;
    return a.key.localeCompare(b.key);
  });
}

/**
 * Pure projection: Record<extid, IndexEntry> → FeatureMatrix.
 * Deterministic regardless of input key order; extids sorted per row.
 */
export function buildMatrix(entries: Record<string, IndexEntry>): FeatureMatrix {
  const tagRows = new Map<string, MatrixRow>();
  const untaggedRow = rowFor(tagRows, UNTAGGED);
  const epicRows = new Map<string, MatrixRow>();
  const unboundRow = rowFor(epicRows, UNBOUND);
  const projectRows = new Map<string, MatrixRow>();
  // Unlike UNTAGGED/UNBOUND, the synthetic project row is ALWAYS kept — the
  // project section renders unconditionally for gate stability.
  const unprojectedRow = rowFor(projectRows, UNPROJECTED);
  let total = 0;

  for (const [extid, entry] of Object.entries(entries)) {
    total++;
    const bucket = bucketOf(entry.status);
    const tags = entry.tags ?? [];
    if (tags.length === 0) credit({ row: untaggedRow, extid: extid, bucket: bucket });
    for (const tag of tags) credit({ row: rowFor(tagRows, tag), extid: extid, bucket: bucket });
    const epic = entry.epic ?? "";
    credit({ row: rowFor(epicRows, epic === "" ? UNBOUND : epic), extid: extid, bucket: bucket });
    const project = entry.project ?? "";
    credit({
      row: rowFor(projectRows, project === "" ? UNPROJECTED : project),
      extid: extid,
      bucket: bucket,
    });
  }

  for (const row of [...tagRows.values(), ...epicRows.values(), ...projectRows.values()]) {
    row.tickets.sort();
  }
  // Zero-total synthetic rows are noise — only render when untagged/unbound
  // tickets actually exist. (UNPROJECTED is exempt: always rendered.)
  if (untaggedRow.total === 0) tagRows.delete(UNTAGGED);
  if (unboundRow.total === 0) epicRows.delete(UNBOUND);

  return {
    total,
    byTag: sortRows(tagRows, UNTAGGED),
    byEpic: sortRows(epicRows, UNBOUND),
    byProject: sortRows(projectRows, UNPROJECTED),
    untagged: untaggedRow.total,
    unbound: unboundRow.total,
    unprojected: unprojectedRow.total,
  };
}

function statusTable(rows: MatrixRow[], label: string): string[] {
  const lines = [
    `| ${label} | Total | ${STATUS_COLUMNS.join(" | ")} |`,
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of rows) {
    const cells = STATUS_COLUMNS.map((c) => r.statuses[c]).join(" | ");
    lines.push(`| ${r.key} | ${r.total} | ${cells} |`);
  }
  return lines;
}

function detailList(rows: MatrixRow[]): string[] {
  if (rows.length === 0) return ["(none)"];
  return rows.map((r) => `- \`${r.key}\` (${r.total}): ${r.tickets.join(", ")}`);
}

/** tag×tag shared-ticket counts, upper triangle in existing (sorted) row order. */
function cooccurrenceTable(rows: MatrixRow[]): string[] {
  const tags = rows.filter((r) => r.key !== UNTAGGED).map((r) => ({
    key: r.key,
    set: new Set(r.tickets),
  }));
  const lines = ["| Tag | Tag | Shared |", "| --- | --- | ---: |"];
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      const a = tags[i]!;
      const b = tags[j]!;
      let shared = 0;
      for (const t of a.set) if (b.set.has(t)) shared++;
      if (shared > 0) lines.push(`| ${a.key} | ${b.key} | ${shared} |`);
    }
  }
  return lines;
}

/**
 * Pure markdown rendering. No timestamps — byte-identical output for the
 * same matrix, so the validate gate compares with string equality.
 */
export function generateMatrixMarkdown(
  m: FeatureMatrix,
  opts: { cooccurrence?: boolean; header?: string; } = {},
): string {
  const lines = [
    ...(opts.header ? [opts.header.replace(/\n$/, ""), ""] : []),
    "<!-- Do not edit manually — regenerate with `giwt plan matrix` -->",
    // Format marker — see FORMAT MARKER in the module doc (v2 = byProject).
    "<!-- feature-matrix format: 2 -->",
    "",
    "# Feature matrix",
    "",
    `Total tickets: **${m.total}** — untagged: **${m.untagged}**`
    + ` — unbound to epic: **${m.unbound}** — unprojected: **${m.unprojected}**`,
    "",
    "## By tag × status",
    "",
    ...statusTable(m.byTag, "Tag"),
    "",
    "## By epic × status",
    "",
    ...statusTable(m.byEpic, "Epic"),
    "",
    "## By project × status",
    "",
    // Always rendered — deterministic output beats conditional sections.
    ...statusTable(m.byProject, "Project"),
    "",
    "## Ticket detail",
    "",
    "### By tag",
    "",
    ...detailList(m.byTag),
    "",
    "### By epic",
    "",
    ...detailList(m.byEpic),
    "",
    "### By project",
    "",
    ...detailList(m.byProject),
    "",
  ];
  if (opts.cooccurrence) {
    lines.push("## Tag co-occurrence", "", ...cooccurrenceTable(m.byTag), "");
  }
  return lines.join("\n");
}

/** Read + parse the ticket index; errors name the path (repo convention).
 * A hand-edited index (stamp mismatch) is rejected with the remedy message
 * — the matrix is a projection of frontmatter, never of manual index data. */
export function readTicketIndex(indexPath: string): Record<string, IndexEntry> {
  // The matrix never invents an empty index: a missing one is an error, as
  // it was before the seam (the check gate must surface the bad path).
  if (!indexArtifactPaths(ticketsDirOf(indexPath)).some((path) => existsSync(path))) {
    throw new Error(`${indexPath}: unreadable (missing ticket index)`);
  }
  // The seam enforces the stamp (legacy) / checksums (shards) and names the
  // path on corrupt input — the matrix is a projection of frontmatter only.
  return readIndexStore(indexPath) as Record<string, IndexEntry>;
}

/** Build + render without writing — the --check/--json path. */
export function matrixOutput(
  indexPath: string,
  opts: { cooccurrence?: boolean; header?: string; } = {},
): { matrix: FeatureMatrix; output: string; } {
  const matrix = buildMatrix(readTicketIndex(indexPath));
  return { matrix, output: generateMatrixMarkdown(matrix, opts) };
}

/** Full generation: read index, render, write the markdown file. */
export interface GenMatrixOpts {
  indexPath: string;
  outPath: string;
  cooccurrence?: boolean;
  /** Overrides the destination-derived SPDX header when given. */
  header?: string;
}

export function genMatrix(
  { indexPath, outPath, cooccurrence, header }: GenMatrixOpts,
): { matrix: FeatureMatrix; output: string; } {
  // The header is a property of the destination path (the nearest
  // REUSE.toml), so every write path derives it here — a caller that
  // passed a path but forgot the header would silently emit headerless bytes.
  const result = matrixOutput(indexPath, {
    ...(cooccurrence !== undefined ? { cooccurrence } : {}),
    header: header ?? generatedHeader(outPath, ".md"),
  });
  writeFileSync(outPath, result.output);
  return result;
}
