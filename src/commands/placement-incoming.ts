// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement incoming [--json]` — report-only scan of the incoming
 * drop zones (`<repoRoot>/incoming` and `<treeDir>/incoming`). Foreign
 * repos dropped there are classified and reported; nothing is ever
 * moved, deleted, or written (moving them is a separate human decision).
 */

import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { getWorktrees } from "../utils/git";
import { log, raw } from "../utils/output";

export const INCOMING_USAGE = "usage: giwt placement incoming [--json]";

export type IncomingKind = "git-repo" | "dir" | "file" | "symlink" | "other" | "unknown";

export interface IncomingEntry {
  name: string;
  path: string;
  kind: IncomingKind;
  note?: string;
}

export interface IncomingReport {
  roots: { path: string; exists: boolean; }[];
  entries: IncomingEntry[];
}

/** Scan roots, deduped when treeDir is the legacy `<repoRoot>/tree`. */
export function incomingRoots(config: WorktreeConfig): string[] {
  return [...new Set([resolve(config.repoRoot, "incoming"), resolve(config.treeDir, "incoming")])];
}

function classify(path: string, registered: Set<string>): Omit<IncomingEntry, "name" | "path"> {
  const notes: string[] = [];
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) {
      try {
        notes.push(`-> ${readlinkSync(path)}`);
      } catch { /* dangling readlink races: note stays empty */ }
      try {
        statSync(path);
      } catch {
        notes.push("broken");
      }
      // A symlink onto a registered worktree is reported, never followed into.
      try {
        if (registered.has(resolve(realpathSync(path)))) notes.push("registered-worktree");
      } catch { /* broken symlink: realpath fails, already noted */ }
      return { kind: "symlink", ...(notes.length ? { note: notes.join("; ") } : {}) };
    }
    if (registered.has(resolve(path))) notes.push("registered-worktree");
    if (st.isDirectory()) {
      if (existsSync(join(path, ".git"))) {
        return { kind: "git-repo", ...(notes.length ? { note: notes.join("; ") } : {}) };
      }
      return { kind: "dir", ...(notes.length ? { note: notes.join("; ") } : {}) };
    }
    if (st.isFile()) return { kind: "file", ...(notes.length ? { note: notes.join("; ") } : {}) };
    return { kind: "other", ...(notes.length ? { note: notes.join("; ") } : {}) };
  } catch (e) {
    return { kind: "unknown", note: `error: ${(e as Error).message}` };
  }
}

/**
 * Scan both incoming roots (read-only). Throws only when a root exists
 * but cannot be stated/listed for a reason other than ENOENT.
 */
export async function scanIncoming(config: WorktreeConfig): Promise<IncomingReport> {
  const registered = new Set<string>();
  try {
    for (const w of await getWorktrees(config.repoRoot)) registered.add(resolve(w.path));
  } catch { /* porcelain unavailable: registered-worktree flags just stay empty */ }
  const roots: IncomingReport["roots"] = [];
  const entries: IncomingEntry[] = [];
  for (const root of incomingRoots(config)) {
    let exists = true;
    try {
      lstatSync(root);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      exists = false;
    }
    roots.push({ path: root, exists });
    if (!exists) continue;
    const names = readdirSync(root).sort();
    for (const name of names) {
      const path = join(root, name);
      entries.push({ name, path, ...classify(path, registered) });
    }
  }
  return { roots, entries };
}

export async function runIncoming(args: string[], config: WorktreeConfig): Promise<void> {
  let json = false;
  for (const arg of args) {
    if (arg === "--json") json = true;
    else {
      log("error", `unknown flag '${arg}'`);
      log("error", INCOMING_USAGE);
      process.exitCode = 1;
      return;
    }
  }
  let report: IncomingReport;
  try {
    report = await scanIncoming(config);
  } catch (e) {
    log("error", `placement incoming: ${(e as Error).message}`);
    process.exitCode = 1;
    return;
  }
  if (json) {
    raw(JSON.stringify(report));
    return;
  }
  const counts = new Map<IncomingKind, number>();
  for (const e of report.entries) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  raw("placement incoming report");
  for (const r of report.roots) raw(`root: ${r.path} (${r.exists ? "exists" : "absent"})`);
  const byKind = [...counts.entries()].sort().map(([k, n]) => `${k}: ${n}`).join(", ");
  raw(`entries: ${report.entries.length}${byKind ? ` (${byKind})` : ""}`);
  if (report.entries.length === 0) raw("  (none)");
  for (const e of report.entries) raw(`  ${e.name}  ${e.kind}${e.note ? `  ${e.note}` : ""}`);
}
