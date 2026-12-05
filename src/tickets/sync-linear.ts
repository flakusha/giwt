// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Linear-Id provenance: a ticket header field for external tracker ids.
 * Never a git issue ref — the two provenance sources stay separate.
 */
import { raw } from "../utils/output";
import type { IndexEntry, SyncReport, TicketFile } from "./sync-ticket-types";

interface ScopeOpts {
  ticketFiles: TicketFile[];
  scope?: Set<string> | undefined;
}

interface RefreshLinearIdOpts {
  fixed: Record<string, IndexEntry>;
  report: SyncReport;
  fileByExtid: Map<string, TicketFile>;
  scope?: Set<string> | undefined;
}

/** Header-derived provenance rows for the report and machine summary. */
export function linearIdLinksFor({ ticketFiles, scope }: ScopeOpts) {
  return ticketFiles.flatMap((tf) => {
    const extid = tf.filename.replace(/\.md$/, "").toUpperCase();
    return tf.linearId && (!scope || scope.has(extid))
      ? [{ extid, linearId: tf.linearId }]
      : [];
  });
}

/** Rendered next to git-issue provenance, and only when ids are present. */
export function renderLinearIdProvenance(report: SyncReport): void {
  if (!report.linearIdLinks?.length) return;
  raw(
    `\n🔵 Linear-Id provenance (external tracker, not a git issue): ${report.linearIdLinks.length}`,
  );
  for (const { extid, linearId } of report.linearIdLinks) {
    raw(`   ${extid}: Linear-Id ${linearId} (not a git issue ref)`);
  }
}

/** Frontmatter drift gate shared by the report and fix branches of runSync. */
export function hasFrontmatterDrift({ index, ticketFiles, scope }: ScopeOpts & {
  index: Record<string, IndexEntry>;
}): boolean {
  return ticketFiles.some((tf) => {
    const extid = tf.filename.replace(/\.md$/, "").toUpperCase();
    if (scope && !scope.has(extid)) return false;
    const entry = index[extid];
    if (!entry) return false;
    return entry.epic !== tf.epic
      || (entry.project ?? "") !== tf.project
      || (entry.linearId ?? "") !== tf.linearId
      || JSON.stringify(entry.tags) !== JSON.stringify(tf.tags);
  });
}

/** Index rewrite pass: mirror each header's Linear-Id onto its entry. */
export function refreshLinearIdField({
  fixed,
  report,
  fileByExtid,
  scope,
}: RefreshLinearIdOpts): void {
  for (const [extid, entry] of Object.entries(fixed)) {
    if (scope && !scope.has(extid)) continue;
    const tf = fileByExtid.get(extid);
    if (!tf || (entry.linearId ?? "") === tf.linearId) continue;
    const updated = { ...entry };
    if (tf.linearId) updated.linearId = tf.linearId;
    else delete updated.linearId;
    fixed[extid] = updated;
    report.fixesApplied.push(`${extid}: linearId updated from frontmatter`);
  }
}
