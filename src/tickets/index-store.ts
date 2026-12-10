// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Ticket index storage seam: legacy single index.json or a sharded layout
 * described by index.shards.json. Both expose the same Record<extid, entry>
 * shape, so consumers never branch on layout. The shard format primitives
 * live in index-shards.ts; this module orchestrates read/write/migrate.
 */

import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { log, raw } from "../utils/output";
import { isLinkedWorktree } from "../utils/worktree-probe";
import {
  atomicWrite,
  type IndexEntries,
  isObject,
  LEGACY_INDEX,
  legacyIndexPath,
  MANIFEST_NAME,
  manifestPathOf,
  parseJson,
  readManifest,
  sha256,
  shardBytesFor,
  shardPathOf,
  shardPrefixFor,
  ticketsDirOf,
  writeManifest,
  writeShards,
} from "./index-shards";
import { assertIndexUnedited, manualEditError, writeIndexStamp } from "./index-stamp";

export {
  type IndexEntries,
  LEGACY_INDEX,
  legacyIndexPath,
  MANIFEST_NAME,
  manifestPathOf,
  ticketsDirOf,
};

export interface WriteIndexStoreOpts {
  repoRoot: string;
  indexPath: string;
  sorted: IndexEntries;
}

/** Refuse the ambiguous state where both layouts claim authority. */
export function assertNoMixedLayout(ticketsDir: string): void {
  const legacy = legacyIndexPath(ticketsDir);
  const manifest = manifestPathOf(ticketsDir);
  if (existsSync(legacy) && existsSync(manifest)) {
    throw new Error(
      `${legacy}: mixed ticket index layout — legacy ${LEGACY_INDEX} and shard manifest ${manifest} `
        + `are both present; delete ${LEGACY_INDEX} to keep the shards, or delete the manifest `
        + "and index.*.json shards to roll back",
    );
  }
}

/** Merge the active layout into one entry map. Missing/corrupt shards and
 * malformed manifests fail closed with a path in the error. */
export function readIndexStore(pathLike: string): IndexEntries {
  const ticketsDir = ticketsDirOf(pathLike);
  const mfPath = manifestPathOf(ticketsDir);
  if (existsSync(mfPath)) assertNoMixedLayout(ticketsDir);
  if (!existsSync(mfPath)) {
    const indexPath = legacyIndexPath(ticketsDir);
    if (!existsSync(indexPath)) return {};
    assertIndexUnedited(indexPath);
    const parsed = parseJson(indexPath);
    return isObject(parsed) ? parsed : {};
  }
  const merged: IndexEntries = {};
  for (const shard of readManifest(ticketsDir).shards) {
    const path = shardPathOf(ticketsDir, shard.path);
    if (!existsSync(path)) throw new Error(`${path}: missing ticket index shard`);
    const text = readFileSync(path, "utf8");
    if (sha256(text) !== shard.sha256) throw manualEditError(path);
    const parsed = parseJson(path);
    const entries = isObject(parsed) ? parsed : {};
    if (Object.keys(entries).length !== shard.count) {
      throw new Error(`${path}: shard count mismatch (expected ${shard.count})`);
    }
    for (const [key, entry] of Object.entries(entries)) {
      if (Object.hasOwn(merged, key)) {
        throw new Error(`${path}: duplicate ticket ${key} across shards`);
      }
      merged[key] = entry;
    }
  }
  return merged;
}

/** Layout description for the sync report. */
export function indexLayout(
  pathLike: string,
): { layout: "legacy" | "sharded"; shardCount: number; } {
  const ticketsDir = ticketsDirOf(pathLike);
  if (!existsSync(manifestPathOf(ticketsDir))) return { layout: "legacy", shardCount: 0 };
  assertNoMixedLayout(ticketsDir);
  return { layout: "sharded", shardCount: readManifest(ticketsDir).shards.length };
}

/** Paths git must treat as generated index artifacts during conflict repair. */
export function indexArtifactPaths(ticketsDir: string): string[] {
  const dir = ticketsDirOf(ticketsDir);
  if (!existsSync(manifestPathOf(dir))) return [legacyIndexPath(dir)];
  return [
    manifestPathOf(dir),
    ...readManifest(dir).shards.map((shard) => shardPathOf(dir, shard.path)),
  ];
}

/** Write through the active layout. Linked worktrees defer every index write
 * to post-merge reconciliation on the target branch. */
export function writeIndexStore({ repoRoot, indexPath, sorted }: WriteIndexStoreOpts): void {
  if (isLinkedWorktree(repoRoot)) {
    log(
      "info",
      "index write deferred — linked worktree; regenerated post-merge on the target branch",
    );
    return;
  }
  const ticketsDir = ticketsDirOf(indexPath);
  const mfPath = manifestPathOf(ticketsDir);
  assertNoMixedLayout(ticketsDir);
  if (!existsSync(mfPath)) {
    atomicWrite(indexPath, `${JSON.stringify(sorted, null, 2)}\n`);
    writeIndexStamp(indexPath);
    raw(`Wrote ${indexPath}`);
    return;
  }
  const old = readManifest(ticketsDir).shards.map((shard) => shard.prefix);
  const prefixes = [
    ...new Set([...old, ...Object.keys(sorted).map((k) => shardPrefixFor(k))]),
  ];
  const records = writeShards(ticketsDir, shardBytesFor(sorted, prefixes));
  writeManifest(ticketsDir, records);
  raw(`Wrote ${mfPath} (${records.length} shards)`);
}

/** Explicit one-way migration. Idempotent: returns changed=false on rerun. */
export function migrateToShards(pathLike: string): { changed: boolean; shards: number; } {
  const ticketsDir = ticketsDirOf(pathLike);
  const mfPath = manifestPathOf(ticketsDir);
  if (existsSync(mfPath)) {
    assertNoMixedLayout(ticketsDir);
    return { changed: false, shards: readManifest(ticketsDir).shards.length };
  }
  const indexPath = legacyIndexPath(ticketsDir);
  const parsed = parseJson(indexPath);
  assertIndexUnedited(indexPath);
  const entries = isObject(parsed) ? parsed : {};
  const prefixes = [...new Set(Object.keys(entries).map((k) => shardPrefixFor(k)))];
  const shardMap = shardBytesFor(entries, prefixes);
  const created = [...shardMap.keys()].map((name) => resolve(ticketsDir, name));
  try {
    const records = writeShards(ticketsDir, shardMap);
    writeManifest(ticketsDir, records);
    rmSync(indexPath, { force: true });
    rmSync(`${indexPath}.stamp`, { force: true });
  } catch (error) {
    for (const path of created) rmSync(path, { force: true });
    rmSync(mfPath, { force: true });
    throw error;
  }
  return { changed: true, shards: created.length };
}

/** Recompute manifest counts/checksums after an external shard repair. */
export function refreshShardManifest(pathLike: string): void {
  const ticketsDir = ticketsDirOf(pathLike);
  assertNoMixedLayout(ticketsDir);
  const records = readManifest(ticketsDir).shards.map((shard) => {
    const path = shardPathOf(ticketsDir, shard.path);
    const text = readFileSync(path, "utf8");
    const parsed = parseJson(path);
    return {
      prefix: shard.prefix,
      path: shard.path,
      count: Object.keys(isObject(parsed) ? parsed : {}).length,
      sha256: sha256(text),
    };
  });
  writeManifest(ticketsDir, records);
}
