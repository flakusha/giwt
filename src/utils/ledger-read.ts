// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
/**
 * Read side of the agent ledger: parsing recent records and the stdout
 * dump. Split from `ledger.ts` for size only — import paths keep working
 * via re-exports there.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "path";
import { ledgerDirOf, type WorktreeConfig } from "./config";
import {
  formatRecord,
  LEDGER_FILENAME,
  LEDGER_MAX_RECORDS,
  type LedgerRecordView,
  normalizeRecord,
} from "./ledger-core";
import { log, raw } from "./output";

export const LEDGER_DUMP_DEFAULT = 10;

/** Legacy ledger dir (`<repoRoot>/tree`) for the dual-read window: defined
 *  only when it differs from the primary ledger dir. */
export function legacyLedgerDirOf(config: WorktreeConfig): string | undefined {
  const legacy = resolve(config.repoRoot, "tree");
  return resolve(legacy) === resolve(ledgerDirOf(config)) ? undefined : legacy;
}

function readLedgerFile(treeDir: string): LedgerRecordView[] {
  try {
    const path = resolve(treeDir, LEDGER_FILENAME);
    if (!existsSync(path)) return [];
    const out: LedgerRecordView[] = [];
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.trim().length === 0) continue;
      try {
        const parsed = normalizeRecord(JSON.parse(line));
        if (parsed !== null) out.push(parsed);
      } catch { /* skip corrupt line */ }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Read the latest records, oldest-first. Returns [] when missing/corrupt.
 * Dual-read window: when legacyDir is given and differs from treeDir, the
 * legacy `<repoRoot>/tree/.ledger.jsonl` is union-merged (dedupe by
 * seq+cmd+ts+pid, sorted by seq then ts) so pre-migration records stay
 * visible until `giwt placement migrate` copies them. Writes never merge.
 *
 * @param treeDir - primary ledger directory
 * @param last - max records to return (capped at LEDGER_MAX_RECORDS)
 * @param legacyDir - optional legacy ledger dir to merge in
 * @returns parsed records, oldest first
 */
// oxlint-disable-next-line giwt-style/options-object-params -- public API compatibility promise
export function readLedger(treeDir: string, last: number, legacyDir?: string): LedgerRecordView[] {
  const capped = Math.max(1, Math.min(last, LEDGER_MAX_RECORDS));
  const all = readLedgerFile(treeDir);
  const merged = legacyDir !== undefined && resolve(legacyDir) !== resolve(treeDir);
  if (merged) all.push(...readLedgerFile(legacyDir));
  const seen = new Set<string>();
  const deduped = all.filter((r) => {
    const key = `${r.seq}|${r.cmd}|${r.ts}|${r.pid}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Single-file reads keep on-disk order (compat); merged reads sort.
  if (merged) deduped.sort((a, b) => a.seq - b.seq || (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return deduped.slice(-capped);
}

/**
 * Dump the latest records to stdout (the shared-state view `finalize`
 * shows before mutating dev). Placeholder when the ledger is empty.
 *
 * @param treeDir - shared tree directory
 * @param count - records to show (default LEDGER_DUMP_DEFAULT)
 */
// oxlint-disable-next-line giwt-style/options-object-params -- public API compatibility promise
export function printRecentLedger(
  treeDir: string,
  count: number = LEDGER_DUMP_DEFAULT,
  legacyDir?: string,
): void {
  const records = readLedger(treeDir, count, legacyDir);
  if (records.length === 0) {
    log("info", "Agent ledger is empty — no recent agent activity");
    return;
  }
  log("info", `Agent ledger (last ${records.length}):`);
  for (const record of records) {
    raw(`  ${formatRecord(record)}`);
  }
}
