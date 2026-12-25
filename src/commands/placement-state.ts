// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * State-file helpers for `giwt placement migrate`: per-file info
 * (line count + ledger tail seq), cross-device/outside-repo warnings,
 * and temp+fsync+rename writes. Split from commands/placement.ts for
 * the file-size budget.
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { STATE_FILENAME } from "../backup/state";
import type { WorktreeConfig } from "../utils/config";
import { LEDGER_FILENAME } from "../utils/ledger-core";

export const STATE_FILES = [LEDGER_FILENAME, STATE_FILENAME] as const;

export interface StateInfo {
  exists: boolean;
  lines: number;
  tailSeq: number | null;
  comparable: number;
}

export type StateDecision = "copy" | "skip" | "refuse";

export function stateInfo(dir: string, name: string): StateInfo {
  const path = join(dir, name);
  if (!existsSync(path)) return { exists: false, lines: 0, tailSeq: null, comparable: -1 };
  let lines: string[] = [];
  try {
    lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim().length > 0);
  } catch {
    return { exists: true, lines: 0, tailSeq: null, comparable: -1 };
  }
  let tailSeq: number | null = null;
  if (name === LEDGER_FILENAME) {
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(lines[i]!) as { seq?: unknown; };
        if (typeof parsed.seq === "number") {
          tailSeq = parsed.seq;
          break;
        }
      } catch { /* skip corrupt line */ }
    }
  }
  return { exists: true, lines: lines.length, tailSeq, comparable: tailSeq ?? lines.length };
}

export function describeState(name: string, info: StateInfo): string {
  if (!info.exists) return `${name}: missing`;
  const seq = info.tailSeq === null ? "n/a" : String(info.tailSeq);
  return `${name}: exists lines=${info.lines} tailSeq=${seq}`;
}

function devOf(dir: string): number | null {
  let cur = resolve(dir);
  for (;;) {
    try {
      return statSync(cur).dev;
    } catch {
      const parent = resolve(cur, "..");
      if (parent === cur) return null;
      cur = parent;
    }
  }
}

export function isInside(dir: string, root: string): boolean {
  const d = resolve(dir);
  const r = resolve(root);
  return d === r || d.startsWith(r + sep);
}

export function placementWarnings(config: WorktreeConfig): string[] {
  const out: string[] = [];
  if (!isInside(config.treeDir, config.repoRoot)) {
    out.push(
      `treeDir ${config.treeDir} is outside repoRoot ${config.repoRoot} — `
        + `backups/snapshots of ${config.repoRoot} will miss worktrees under ${config.treeDir} `
        + `— include it in backup scope`,
    );
  }
  const treeDev = devOf(config.treeDir);
  const repoDev = devOf(config.repoRoot);
  if (treeDev !== null && repoDev !== null && treeDev !== repoDev) {
    out.push(
      `treeDir ${config.treeDir} is on a different device than repoRoot ${config.repoRoot} `
        + `(dev ${treeDev} != ${repoDev}) — EXDEV staging risk for cross-device renames/copies`,
    );
  }
  return out;
}

export function atomicWrite(path: string, bytes: Buffer): void {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, bytes);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw error;
  }
  closeSync(fd);
  renameSync(tmp, path);
}

/** Copy gate: never clobber a newer target (comparable = ledger tail seq,
 *  else line count); equal target is a no-op skip. */
export function decideState(source: StateInfo, target: StateInfo): StateDecision {
  if (!source.exists) return "skip";
  if (!target.exists) return "copy";
  if (target.comparable > source.comparable) return "refuse";
  if (target.comparable === source.comparable) return "skip";
  return "copy";
}
