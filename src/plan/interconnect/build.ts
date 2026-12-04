// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Interconnect graph derivation. One immutable in-memory snapshot per run
 * (./snapshot: every plan file read exactly once and re-verified before a
 * verdict — TOCTOU guard), then pure derivation: producer edges from
 * code-map ownership, consume/sibling edges from shared src paths directed
 * by **Related:** links, epic ownership edges, **Generates:** artifact
 * declarations, and feature-matrix-derived sibling edges (./matrix).
 * Deterministic: plain code-unit sorts everywhere (stable across machines,
 * unlike localeCompare) and deterministic dedupe of edges.
 */

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { parseTicketText } from "../../tickets/sync-parse";
import type { IndexEntry, TicketFile } from "../../tickets/sync-ticket-types";
import { type CodeMap, readMap } from "../code-map";
import { normalizeEpicRef, relatedRefTokens } from "../metadata-fields";
import { extractSrcRefs, stripMarkdownCode } from "../src-refs";
import { collectArtifactNodes, generatesTargets } from "./artifacts";
import { deriveMatrixSiblingEdges, readIndexEntries } from "./matrix";
import { buildResolution, byStr, resolveRef } from "./resolve";
import { type SnapshotFile, snapshotInterconnectInputs } from "./snapshot";
import type {
  InterconnectEdge,
  InterconnectFinding,
  InterconnectGraph,
  InterconnectNode,
  InterconnectOptions,
} from "./types";

/** src ownership per node id: code-map.json when present (the fresh
 * source), else a direct src-ref extraction from the snapshot prose with a
 * warn finding pointing at `giwt plan code-map`. */
interface OwnershipByNodeOpts {
  snapshot: SnapshotFile[];
  codeMapPath: string;
  findings: InterconnectFinding[];
}

function ownershipByNode(
  { snapshot, codeMapPath, findings }: OwnershipByNodeOpts,
): Map<string, string[]> {
  const byNode = new Map<string, string[]>();
  if (!existsSync(codeMapPath)) {
    findings.push({
      level: "warn",
      file: codeMapPath,
      field: "code-map.json",
      message:
        `${codeMapPath}: missing — src ownership extracted from plan prose; run \`giwt plan code-map\``,
    });
    for (const f of snapshot) {
      const refs = [...new Set(extractSrcRefs(stripMarkdownCode(f.text)).map((r) => r.path))].sort(
        byStr,
      );
      if (refs.length > 0) byNode.set(basename(f.rel).replace(/\.md$/, ""), refs);
    }
    return byNode;
  }
  const map: CodeMap = readMap(codeMapPath);
  const relByBasename = new Map(snapshot.map((f) => [basename(f.rel), f.rel]));
  for (const [src, entries] of Object.entries(map).sort((a, b) => byStr(a[0], b[0]))) {
    for (const e of entries) {
      const nodeId = relByBasename.get(basename(e.source));
      if (nodeId === undefined) continue; // code-map source outside the plan dirs
      const id = basename(nodeId).replace(/\.md$/, "");
      const list = byNode.get(id) ?? [];
      if (!list.includes(src)) list.push(src);
      byNode.set(id, list);
    }
  }
  return byNode;
}

/**
 * Derive the graph from one input snapshot. The snapshot defaults to a
 * fresh read; callers that hold their own (interconnectOutputs) thread it
 * in so the TOCTOU verify checks the exact bytes the graph was built from.
 */
export function buildInterconnect(
  opts: InterconnectOptions,
  snapshot: SnapshotFile[] = snapshotInterconnectInputs(opts),
): InterconnectGraph {
  const findings: InterconnectFinding[] = [];
  const res = buildResolution({
    snapshot: snapshot,
    indexPath: opts.indexPath,
    findings: findings,
  });
  const ownership = ownershipByNode({
    snapshot: snapshot,
    codeMapPath: opts.codeMapPath,
    findings: findings,
  });

  const parsedByNode = new Map<string, TicketFile | null>();
  const planNodes: InterconnectNode[] = snapshot.map((f): InterconnectNode => {
    const id = basename(f.rel).replace(/\.md$/, "");
    const tf = parseTicketText({ ticketText: f.text, filePath: f.abs, source: f.rel });
    parsedByNode.set(id, tf);
    const header = f.text.split("\n").slice(0, 30).join("\n");
    const related: string[] = [];
    for (const token of relatedRefTokens(header)) {
      const target = resolveRef(f.rel, token, res, findings);
      if (target !== null) related.push(basename(target).replace(/\.md$/, ""));
    }
    const generates = generatesTargets({ file: f.rel, header: header, findings: findings });
    return {
      id,
      kind: f.rel.includes("/epics/") ? "epic" : "ticket",
      path: f.rel,
      title: tf?.title ?? id,
      status: tf?.status ?? "undefined",
      srcRefs: ownership.get(id) ?? [],
      related: [...new Set(related)].sort(byStr),
      ...(generates.length > 0 ? { generates } : {}),
    };
  }).sort((a, b) => byStr(a.id, b.id));
  // Declared artifacts join the node set (sorted with plan nodes); their
  // generates edges come from the same `generates` lists in deriveEdges.
  const nodes = [...planNodes, ...collectArtifactNodes(planNodes, findings)].sort((a, b) =>
    byStr(a.id, b.id)
  );

  const ownersBySrc = new Map<string, string[]>();
  for (const n of nodes) {
    for (const src of n.srcRefs) {
      const owners = ownersBySrc.get(src) ?? [];
      if (!owners.includes(n.id)) owners.push(n.id);
      ownersBySrc.set(src, owners);
    }
  }
  const srcNodes = [...ownersBySrc.entries()]
    .map(([path, owners]) => ({ path, owners: owners.sort(byStr) }))
    .sort((a, b) => byStr(a.path, b.path));
  // Matrix sibling derivation reads the ticket index tolerantly: missing
  // or unparseable means no derived edges (buildResolution already warned).
  const indexEntries = readIndexEntries(opts);

  return {
    nodes,
    srcNodes,
    edges: deriveEdges({
      nodes: nodes,
      parsedByNode: parsedByNode,
      ownersBySrc: ownersBySrc,
      matrixEntries: indexEntries,
      findings: findings,
    }),
    findings: findings.sort((
      a,
      b,
    ) => (a.file === b.file ? byStr(a.message, b.message) : byStr(a.file, b.file))),
  };
}

/** Edges: produces (node→src), related, generates (declared artifacts), owns
 * (epic membership), and the shared-src consume/sibling pairs. `via` lists
 * are deduped per pair. Matrix-derived sibling edges (feature-matrix
 * co-membership, provenance-marked) merge in last. */
interface DeriveEdgesOpts {
  nodes: InterconnectNode[];
  parsedByNode: Map<string, TicketFile | null>;
  ownersBySrc: Map<string, string[]>;
  matrixEntries: Record<string, IndexEntry> | null;
  findings: InterconnectFinding[];
}

function deriveEdges(
  { nodes, parsedByNode, ownersBySrc, matrixEntries, findings }: DeriveEdgesOpts,
): InterconnectEdge[] {
  const edges: InterconnectEdge[] = [];
  // generates targets resolve only to artifact nodes — escape/collision
  // rejections never entered the node set, so a generates edge can never
  // point at a plan node or a src path.
  const artifactIds = new Set(nodes.filter((n) => n.kind === "artifact").map((n) => n.id));
  for (const n of nodes) {
    for (const src of n.srcRefs) edges.push({ from: n.id, kind: "produces", to: src });
    for (const target of n.related) edges.push({ from: n.id, kind: "related", to: target });
    for (const target of n.generates ?? []) {
      if (artifactIds.has(target)) edges.push({ from: n.id, kind: "generates", to: target });
    }
    if (n.kind !== "ticket") continue;
    const epicSlug = normalizeEpicRef(parsedByNode.get(n.id)?.epic ?? "");
    if (epicSlug === null) continue;
    if (nodes.some((x) => x.kind === "epic" && x.id === epicSlug)) {
      edges.push({ from: epicSlug, kind: "owns", to: n.id });
    } else {
      findings.push({
        level: "warn",
        file: n.path,
        field: "**Epic:**",
        message: `${n.path}: **Epic:** '${epicSlug}' names no epic file — no owns edge`,
      });
    }
  }
  // Shared-src pairs: a Related direction makes the referrer a consumer
  // (A Related-names B ⇒ A consumes B's code); no direction = siblings.
  const relatedSet = new Set(nodes.flatMap((n) => n.related.map((t) => `${n.id}->${t}`)));
  const pairVia = new Map<string, string[]>();
  for (const [src, owners] of [...ownersBySrc.entries()].sort((a, b) => byStr(a[0], b[0]))) {
    for (const a of owners) {
      for (const b of owners) {
        if (a === b) continue;
        if (relatedSet.has(`${a}->${b}`)) {
          pushVia({ map: pairVia, key: `consumes|${a}|${b}`, src: src });
        } else if (a < b && !relatedSet.has(`${b}->${a}`)) {
          pushVia({ map: pairVia, key: `sibling|${a}|${b}`, src: src });
        }
      }
    }
  }
  for (const [key, via] of [...pairVia.entries()].sort((a, b) => byStr(a[0], b[0]))) {
    const [kind, from, to] = key.split("|");
    edges.push({
      from: from!,
      kind: kind as "consumes" | "sibling",
      to: to!,
      via: [...via].sort(byStr).join("; "),
    });
  }
  // Matrix-derived siblings (feature-matrix co-membership) join last, so a
  // pair that already has a shared-src sibling record is never duplicated.
  const srcSiblingPairs = new Set(
    [...pairVia.keys()]
      .filter((k) => k.startsWith("sibling|"))
      .map((k) => k.slice("sibling|".length)),
  );
  return [
    ...edges,
    ...deriveMatrixSiblingEdges({
      entries: matrixEntries,
      nodes: nodes,
      relatedSet: relatedSet,
      srcSiblingPairs: srcSiblingPairs,
    }),
  ].sort((a, b) =>
    byStr(
      `${a.kind}|${a.from}|${a.to}|${a.via ?? ""}`,
      `${b.kind}|${b.from}|${b.to}|${b.via ?? ""}`,
    )
  );
}

/** Append `src` to `key`'s via list, deduped — shared via merging for
 * consumes/sibling edges (build + matrix derivation). */
interface PushViaOpts {
  map: Map<string, string[]>;
  key: string;
  src: string;
}

export function pushVia({ map, key, src }: PushViaOpts): void {
  const list = map.get(key) ?? [];
  if (!list.includes(src)) list.push(src);
  map.set(key, list);
}
