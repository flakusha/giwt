// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Ticket index storage seam: legacy single index.json or a sharded layout
 * described by index.shards.json. Both expose the same Record<extid, entry>
 * shape, so consumers never branch on layout.
 */

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { log, raw } from "../utils/output";
import { isLinkedWorktree } from "../utils/worktree-probe";
import { assertIndexUnedited, manualEditError, writeIndexStamp } from "./index-stamp";

export const LEGACY_INDEX = "index.json";
export const MANIFEST_NAME = "index.shards.json";
const MANIFEST_VERSION = 1;
const SHARD_RE = /^index\.([A-Z][A-Z0-9_-]*)\.json$/;

export interface ShardRecord {
  prefix: string;
  path: string;
  count: number;
  sha256: string;
}

interface Manifest {
  version: number;
  shards: ShardRecord[];
}

export type IndexEntries = Record<string, unknown>;

export interface WriteIndexStoreOpts {
  repoRoot: string;
  indexPath: string;
  sorted: IndexEntries;
}

function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

function isObject(value: unknown): value is IndexEntries {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`${path}: unreadable (${(error as Error).message})`, { cause: error });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`${path}: invalid JSON (${(error as Error).message})`, { cause: error });
  }
}

/** Accept either a tickets dir or a legacy index path — call sites use both. */
export function ticketsDirOf(pathLike: string): string {
  const name = basename(pathLike);
  return resolve(name === LEGACY_INDEX || name === MANIFEST_NAME ? dirname(pathLike) : pathLike);
}

export function legacyIndexPath(ticketsDir: string): string {
  return resolve(ticketsDir, LEGACY_INDEX);
}

export function manifestPathOf(ticketsDir: string): string {
  return resolve(ticketsDir, MANIFEST_NAME);
}

function shardPathOf(ticketsDir: string, path: string): string {
  // Manifest paths are basenames only: no traversal, no subdirectories.
  if (typeof path !== "string" || path !== basename(path) || !SHARD_RE.test(path)) {
    throw new Error(`${manifestPathOf(ticketsDir)}: unsafe shard path ${String(path)}`);
  }
  return resolve(ticketsDir, path);
}

function readManifest(ticketsDir: string): Manifest {
  const path = manifestPathOf(ticketsDir);
  const parsed = parseJson(path);
  if (
    !isObject(parsed)
    || parsed.version !== MANIFEST_VERSION
    || !Array.isArray(parsed.shards)
    || parsed.shards.some((s) => !isObject(s))
  ) {
    throw new Error(`${path}: malformed shard manifest`);
  }
  return parsed as unknown as Manifest;
}

function atomicWrite(path: string, bytes: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
}

/** Merge the active layout into one entry map. Missing/corrupt shards and
 * malformed manifests fail closed with a path in the error. */
export function readIndexStore(pathLike: string): IndexEntries {
  const ticketsDir = ticketsDirOf(pathLike);
  const mfPath = manifestPathOf(ticketsDir);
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
  return existsSync(manifestPathOf(ticketsDir))
    ? { layout: "sharded", shardCount: readManifest(ticketsDir).shards.length }
    : { layout: "legacy", shardCount: 0 };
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

function shardBytesFor(
  sorted: IndexEntries,
  prefixes: string[],
): Map<string, { prefix: string; bytes: string; }> {
  const grouped = new Map<string, IndexEntries>();
  for (const prefix of prefixes) grouped.set(prefix, {});
  for (const [key, entry] of Object.entries(sorted)) {
    const prefix = key.split("-")[0] || "MISC";
    const bucket = grouped.get(prefix) ?? {};
    bucket[key] = entry;
    grouped.set(prefix, bucket);
  }
  const result = new Map<string, { prefix: string; bytes: string; }>();
  for (const [prefix, entries] of grouped) {
    result.set(`index.${prefix}.json`, { prefix, bytes: `${JSON.stringify(entries, null, 2)}\n` });
  }
  return result;
}

function writeShards(
  ticketsDir: string,
  shards: Map<string, { prefix: string; bytes: string; }>,
): ShardRecord[] {
  const staged: Array<{ path: string; bytes: string; }> = [];
  for (const [name, { bytes }] of shards) {
    const path = resolve(ticketsDir, name);
    writeFileSync(`${path}.tmp-${process.pid}`, bytes);
    staged.push({ path, bytes });
  }
  for (const { path } of staged) renameSync(`${path}.tmp-${process.pid}`, path);
  return staged.map(({ path, bytes }) => ({
    prefix: basename(path).replace(/^index\./, "").replace(/\.json$/, ""),
    path: basename(path),
    count: Object.keys(JSON.parse(bytes) as IndexEntries).length,
    sha256: sha256(bytes),
  }));
}

function writeManifest(ticketsDir: string, records: ShardRecord[]): void {
  const sorted = [...records].sort((a, b) => a.path.localeCompare(b.path));
  atomicWrite(
    manifestPathOf(ticketsDir),
    `${JSON.stringify({ version: MANIFEST_VERSION, shards: sorted }, null, 2)}\n`,
  );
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
  if (!existsSync(mfPath)) {
    atomicWrite(indexPath, `${JSON.stringify(sorted, null, 2)}\n`);
    writeIndexStamp(indexPath);
    raw(`Wrote ${indexPath}`);
    return;
  }
  const old = readManifest(ticketsDir).shards.map((shard) => shard.prefix);
  const prefixes = [
    ...new Set([...old, ...Object.keys(sorted).map((k) => k.split("-")[0] || "MISC")]),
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
    return { changed: false, shards: readManifest(ticketsDir).shards.length };
  }
  const indexPath = legacyIndexPath(ticketsDir);
  const parsed = parseJson(indexPath);
  assertIndexUnedited(indexPath);
  const entries = isObject(parsed) ? parsed : {};
  const prefixes = [...new Set(Object.keys(entries).map((k) => k.split("-")[0] || "MISC"))];
  const created = [...shardBytesFor(entries, prefixes).keys()].map((name) =>
    resolve(ticketsDir, name)
  );
  try {
    const records = writeShards(ticketsDir, shardBytesFor(entries, prefixes));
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
