// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Sharded ticket-index layout primitives: the legacy `index.json` path,
 * the `index.shards.json` manifest, deterministic per-type shard bytes,
 * and change-only shard writes. `index-store.ts` is the seam consumers
 * call; this module owns the on-disk shard format.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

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

export function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

export function isObject(value: unknown): value is IndexEntries {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic shard bucket for an extid: its type prefix, upper-cased and
 * sanitized to the manifest shard-name alphabet; anything else is MISC. */
export function shardPrefixFor(key: string): string {
  const bucket = (key.split("-")[0] ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
  return /^[A-Z]/.test(bucket) ? bucket : "MISC";
}

export function parseJson(path: string): unknown {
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

export function shardPathOf(ticketsDir: string, path: string): string {
  // Manifest paths are basenames only: no traversal, no subdirectories.
  if (typeof path !== "string" || path !== basename(path) || !SHARD_RE.test(path)) {
    throw new Error(`${manifestPathOf(ticketsDir)}: unsafe shard path ${String(path)}`);
  }
  return resolve(ticketsDir, path);
}

export function readManifest(ticketsDir: string): Manifest {
  const path = manifestPathOf(ticketsDir);
  const parsed = parseJson(path);
  if (
    !isObject(parsed)
    || parsed.version !== MANIFEST_VERSION
    || !Array.isArray(parsed.shards)
    || parsed.shards.some(
      (s) =>
        typeof s.prefix !== "string"
        || typeof s.path !== "string"
        || typeof s.count !== "number"
        || typeof s.sha256 !== "string",
    )
  ) {
    throw new Error(`${path}: malformed shard manifest`);
  }
  return parsed as unknown as Manifest;
}

export function atomicWrite(path: string, bytes: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
}

export function shardBytesFor(
  sorted: IndexEntries,
  prefixes: string[],
): Map<string, { prefix: string; bytes: string; }> {
  const grouped = new Map<string, IndexEntries>();
  for (const prefix of prefixes) grouped.set(prefix, {});
  for (
    const [key, entry] of Object.entries(sorted).sort(([a], [b]) => compareCodePoints(a, b))
  ) {
    const prefix = shardPrefixFor(key);
    const bucket = grouped.get(prefix) ?? {};
    bucket[key] = entry;
    grouped.set(prefix, bucket);
  }
  const result = new Map<string, { prefix: string; bytes: string; }>();
  for (const prefix of [...grouped.keys()].sort(compareCodePoints)) {
    result.set(`index.${prefix}.json`, {
      prefix,
      bytes: `${JSON.stringify(grouped.get(prefix), null, 2)}\n`,
    });
  }
  return result;
}

export function writeShards(
  ticketsDir: string,
  shards: Map<string, { prefix: string; bytes: string; }>,
): ShardRecord[] {
  const staged: Array<{ path: string; bytes: string; }> = [];
  const records: ShardRecord[] = [];
  for (const [name, { bytes }] of shards) {
    const path = resolve(ticketsDir, name);
    records.push({
      prefix: name.slice("index.".length, -".json".length),
      path: name,
      count: Object.keys(JSON.parse(bytes) as IndexEntries).length,
      sha256: sha256(bytes),
    });
    // Only shards whose bytes changed are rewritten: untouched shards keep
    // their mtime/inode, so disjoint branch writes stay minimal in git.
    if (existsSync(path) && readFileSync(path, "utf8") === bytes) continue;
    writeFileSync(`${path}.tmp-${process.pid}`, bytes);
    staged.push({ path, bytes });
  }
  for (const { path } of staged) renameSync(`${path}.tmp-${process.pid}`, path);
  return records;
}

export function writeManifest(ticketsDir: string, records: ShardRecord[]): void {
  const sorted = [...records].sort((a, b) => compareCodePoints(a.path, b.path));
  atomicWrite(
    manifestPathOf(ticketsDir),
    `${JSON.stringify({ version: MANIFEST_VERSION, shards: sorted }, null, 2)}\n`,
  );
}
