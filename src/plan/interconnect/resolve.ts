// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * **Related:** ref resolution for the interconnect graph: path-escape
 * rejection, then exact slug / index-extid / unique-prefix resolution.
 * Anything unresolvable becomes an error finding naming file, field, and
 * path — never a guess, never a silent skip.
 */

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { indexArtifactPaths, readIndexStore, ticketsDirOf } from "../../tickets/index-store";
import { canonicalIndexOrder, type IndexEntryLike } from "../index-projection";
import type { SnapshotFile } from "./snapshot";
import type { InterconnectFinding } from "./types";

/** Default code-unit sort — byte-stable across machines (localeCompare is not). */
export function byStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Path-shaped nonsense in a plan-declared ref value — absolute paths and
 * `..` climbs. Shared guard for **Related:** and **Generates:** tokens:
 * rejected up front, never resolved or followed. */
const ESCAPE_RE = /^(?:\/|[A-Za-z]:[\\/])|(?:^|[\\/])\.\.?(?:[\\/]|$)/;

/** Whether a declared ref value escapes the plan root. */
export function escapesPlanRoot(value: string): boolean {
  return ESCAPE_RE.test(value);
}

export interface ResolutionMaps {
  /** basename-slug → node rel path. */
  bySlug: Map<string, string>;
  /** index extid → node rel path. */
  byExtid: Map<string, string>;
}

/** Resolution maps from the snapshot (exact basenames) plus the ticket
 * index (extid → source), the index iterated in canonical order. */
interface BuildResolutionOpts {
  snapshot: SnapshotFile[];
  indexPath: string | undefined;
  findings: InterconnectFinding[];
}

export function buildResolution(
  { snapshot, indexPath, findings }: BuildResolutionOpts,
): ResolutionMaps {
  const bySlug = new Map<string, string>();
  for (const f of snapshot) bySlug.set(basename(f.rel).replace(/\.md$/, ""), f.rel);
  const byExtid = new Map<string, string>();
  if (indexPath === undefined) return { bySlug, byExtid };
  if (!indexArtifactPaths(ticketsDirOf(indexPath)).some((p) => existsSync(p))) {
    findings.push({
      level: "warn",
      file: indexPath,
      field: "index.json",
      message: `${indexPath}: ticket index missing — extid Related resolution degraded`,
    });
    return { bySlug, byExtid };
  }
  // Fail closed: the seam rejects corrupt indexes / mismatched stamps and
  // checksums instead of degrading resolution on bad data.
  const index = canonicalIndexOrder(readIndexStore(indexPath) as Record<string, IndexEntryLike>);
  for (const [extid, entry] of Object.entries(index)) {
    if (entry === null || typeof entry !== "object") continue;
    const node = entry.source === undefined
      ? undefined
      : bySlug.get(basename(entry.source).replace(/\.md$/, ""));
    if (node !== undefined) byExtid.set(extid, node);
  }
  return { bySlug, byExtid };
}

/**
 * Resolve one **Related:** token to a node rel path: exact slug, index
 * extid, then a unique `slug-` prefix match (a typed id like FEAT-036
 * naming FEAT-036-add-foo.md). Anything else is an error finding naming
 * file, field, and path — never a guess.
 */
// oxlint-disable-next-line giwt-style/options-object-params -- public API compatibility
export function resolveRef(
  file: string,
  ref: string,
  res: ResolutionMaps,
  findings: InterconnectFinding[],
): string | null {
  if (escapesPlanRoot(ref)) {
    findings.push({
      level: "error",
      file,
      field: "**Related:**",
      message: `${file}: **Related:** '${ref}' escapes the plan root — rejected, never followed`,
    });
    return null;
  }
  const norm = ref.replace(/^\.plan\/(?:tickets|epics)\//, "").replace(/\.md$/, "");
  const exact = res.bySlug.get(norm) ?? res.byExtid.get(norm) ?? res.byExtid.get(ref);
  if (exact !== undefined) return exact;
  const prefix = [...res.bySlug.keys()].filter((k) => k.startsWith(`${norm}-`)).sort(byStr);
  if (prefix.length === 1) return res.bySlug.get(prefix[0]!)!;
  findings.push({
    level: "error",
    file,
    field: "**Related:**",
    message: prefix.length > 1
      ? `${file}: **Related:** '${ref}' is ambiguous — matches ${prefix.join(", ")}`
      : `${file}: **Related:** '${ref}' resolves to no plan file in .plan/tickets or .plan/epics`,
  });
  return null;
}
