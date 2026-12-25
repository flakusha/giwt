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
  mkdirSync,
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
import { gitSyncQuiet } from "../utils/git";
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

export type PlacementHazardKind = "outside-repo" | "different-repo" | "cross-device";

export interface PlacementHazard {
  kind: PlacementHazardKind;
  treeDir: string;
  repoRoot: string;
  message: string;
  otherRepoRoot?: string;
  treeDev?: number;
  repoDev?: number;
}

function commonDirOf(dir: string): string {
  const out = gitSyncQuiet(dir, "rev-parse", "--git-common-dir");
  return out ? resolve(dir, out) : resolve(dir, ".git");
}

/** Nearest ancestor (starting at treeDir itself) holding a `.git` entry. */
function gitBoundaryOf(dir: string): string | null {
  let cur = resolve(dir);
  for (;;) {
    if (existsSync(join(cur, ".git"))) return cur;
    const parent = resolve(cur, "..");
    if (parent === cur) return null;
    cur = parent;
  }
}

/**
 * Shared placement-hazard core for `placement migrate` warnings and the
 * doctor `placement` check — one definition so the two never diverge.
 * `outside-repo` keeps the P1 backup-scope wording; `different-repo`
 * fires only when treeDir sits inside another git repo; `cross-device`
 * fires on differing nearest-ancestor stat.dev values (EXDEV risk).
 */
export function placementHazards(
  config: Pick<WorktreeConfig, "repoRoot" | "treeDir">,
): PlacementHazard[] {
  const out: PlacementHazard[] = [];
  const { repoRoot, treeDir } = config;
  if (!isInside(treeDir, repoRoot)) {
    out.push({
      kind: "outside-repo",
      treeDir,
      repoRoot,
      message: `treeDir ${treeDir} is outside repoRoot ${repoRoot} — `
        + `backups/snapshots of ${repoRoot} will miss worktrees under ${treeDir} `
        + `— include it in backup scope`,
    });
    const boundary = gitBoundaryOf(treeDir);
    if (boundary !== null && commonDirOf(boundary) !== commonDirOf(resolve(repoRoot))) {
      out.push({
        kind: "different-repo",
        treeDir,
        repoRoot,
        otherRepoRoot: boundary,
        message: `treeDir ${treeDir} is inside a different git repository (${boundary}) `
          + `— worktrees under it register against that repo, not ${repoRoot}`,
      });
    }
  }
  const treeDev = devOf(treeDir);
  const repoDev = devOf(repoRoot);
  if (treeDev !== null && repoDev !== null && treeDev !== repoDev) {
    out.push({
      kind: "cross-device",
      treeDir,
      repoRoot,
      treeDev,
      repoDev,
      message: `treeDir ${treeDir} is on a different device than repoRoot ${repoRoot} `
        + `(dev ${treeDev} != ${repoDev}) — EXDEV staging risk for cross-device renames/copies`,
    });
  }
  return out;
}

export function placementWarnings(config: WorktreeConfig): string[] {
  return placementHazards(config)
    .filter((h) => h.kind !== "different-repo")
    .map((h) => h.message);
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

/** Next free archive path under targetDir for the given UTC date. */
export function nextArchivePath(targetDir: string, date: string): string {
  const base = join(targetDir, "archive", `${date}-legacy-ledger`);
  let candidate = `${base}.jsonl`;
  let n = 2;
  while (existsSync(candidate)) candidate = `${base}-${n++}.jsonl`;
  return candidate;
}

/**
 * Archive the source ledger's current bytes under target archive dir
 * (atomicWrite, byte-verified). Source never modified/deleted. Only
 * called when the ledger was actually copied this run — on the
 * already-migrated/skip path the source is superseded, so no archive.
 */
/** Archive only when the ledger file was copied this run; else null. */
// oxlint-disable-next-line giwt-style/options-object-params -- positional path triple mirrors atomicWrite style
export function archiveLedgerIfCopied(
  copied: readonly string[],
  sourceDir: string,
  targetDir: string,
  date: string,
): string | null {
  return copied.includes(LEDGER_FILENAME) ? archiveSourceLedger(sourceDir, targetDir, date) : null;
}

// oxlint-disable-next-line giwt-style/options-object-params -- positional path triple mirrors atomicWrite style
export function archiveSourceLedger(sourceDir: string, targetDir: string, date: string): string {
  const bytes = readFileSync(join(sourceDir, LEDGER_FILENAME));
  const path = nextArchivePath(targetDir, date);
  mkdirSync(join(targetDir, "archive"), { recursive: true });
  atomicWrite(path, bytes);
  if (!readFileSync(path).equals(bytes)) {
    throw new Error(`archive verify failed for ${path}: bytes differ from source ledger`);
  }
  return path;
}

/** Target resolution: flag > GIWT_LEDGER_DIR > config ledgerDir > settings paths > treeDir. */
export function resolveLedgerTargetDir(flag: string | undefined, config: WorktreeConfig): string {
  if (flag !== undefined) return resolve(config.repoRoot, flag);
  if (process.env.GIWT_LEDGER_DIR) return resolve(process.env.GIWT_LEDGER_DIR);
  if (config.ledgerDir) return resolve(config.ledgerDir);
  if (config.settings.paths.ledgerDir) {
    return resolve(config.repoRoot, config.settings.paths.ledgerDir);
  }
  return resolve(config.treeDir);
}
