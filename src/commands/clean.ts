// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
// size-allow: 300

/**
 * `giwt clean` — age/size-capped pruning of the scratchpad under
 * `<worktreeRoot>/<settings.scratch.root>` (default `.tmp`).
 *
 * Dry-run is the default: the per-class prune plan is printed and nothing
 * is deleted. `--apply` removes the candidates (files plain, cov-* dirs
 * recursively) and reports bytes freed. `--json` makes the raw JSON
 * payload the only stdout content — the run-record announce and every
 * log() line stay off stdout (same isolation as `doctor check --json`,
 * ticket FIX-json-output-polluted-by-run-record-announcement).
 *
 * All scanning lives in utils/scratch.ts, shared with the planned `doctor
 * scratchpad` check. Deletion failures are collected per artifact, the
 * rest of the plan still runs, and the command sets process.exitCode = 1
 * (NOT process.exit) so run-record outcome/ledger hooks still fire.
 */

import { existsSync, lstatSync, rmSync } from "node:fs";
import { join } from "node:path";
import { scanFlags } from "../utils/args-scan.ts";
import type { WorktreeConfig } from "../utils/config.ts";
import { type OutFormat, parseOutFlags, renderRecords } from "../utils/emit.ts";
import { log, outcomeLine, raw, setOutputFormat } from "../utils/output.ts";
import { activeRun } from "../utils/runlog.ts";
import { scanScratch } from "../utils/scratch.ts";
import type { ScratchClass, ScratchScan } from "../utils/scratch.ts";

interface CleanOptions {
  apply: boolean;
  /** Machine output format (--json/--toml/--emoji); "human" prints the plan. */
  format: OutFormat;
  verbose: boolean;
}

interface DeleteFailure {
  path: string;
  error: string;
}

/** 1024-based human bytes, one decimal below 100 of a unit ("0 B",
 *  "112 B", "1.1 MB", "112 KB", "1.3 GB"). Shared with finalize's scratchpad
 *  prune so both report freed bytes identically. */
export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n;
  let i = -1;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]!}`;
}

function printHelp(): void {
  raw("Usage: giwt clean [--dry-run] [--apply] [--json|--toml|--emoji] [--verbose]");
  raw("  --dry-run   print the prune plan per class (default; nothing is deleted)");
  raw("  --apply     run the prune and report bytes freed");
  raw("  --json      machine-readable plan/result on stdout (--toml/--emoji also supported)");
  raw("  --verbose   list every candidate path, not just per-class totals");
}

const CLEAN_FLAGS = {
  "--apply": { value: "none" },
  "--dry-run": { value: "none" },
  "--verbose": { value: "none" },
} as const;

/** Raw string[] parsing in the doctor.ts style: no values, flags only.
 *  --apply/--dry-run override each other, last occurrence wins. Output
 *  flags (--json/--toml/--emoji) come from the shared parseOutFlags —
 *  precedence json > toml > emoji, with a warn when several were given.
 *  Unknown flags exit hard (process.exit) — there is no partial plan worth
 *  recording for a typo'd invocation. */
function parseArgs(args: string[]): CleanOptions {
  const { format, rest } = parseOutFlags(args);
  if (args.filter((a) => a === "--json" || a === "--toml" || a === "--emoji").length > 1) {
    log("warn", `multiple output flags given — using --${format}`);
  }
  const out: CleanOptions = { apply: false, format, verbose: false };
  let scan: ReturnType<typeof scanFlags>;
  try {
    scan = scanFlags(rest, CLEAN_FLAGS);
  } catch (error) {
    log("error", (error as Error).message);
    log("error", "usage: giwt clean [--dry-run] [--apply] [--json|--toml|--emoji] [--verbose]");
    process.exit(1);
  }
  if (scan.positionals.length > 0) {
    log("error", `unknown flag '${scan.positionals[0]}'`);
    log("error", "usage: giwt clean [--dry-run] [--apply] [--json|--toml|--emoji] [--verbose]");
    process.exit(1);
  }
  // --apply/--dry-run override each other, last occurrence wins.
  for (const name of scan.order) {
    if (name === "--apply") out.apply = true;
    else if (name === "--dry-run") out.apply = false;
    else if (name === "--verbose") out.verbose = true;
  }
  // cli.ts only forces machine format for --json; --toml/--emoji must
  // route the progress log lines (and the outcome line) to stderr
  // themselves so stdout carries only the payload (same as sync.ts).
  if (out.format !== "human") setOutputFormat("json");
  return out;
}

/** Delete one scanned candidate. Directories (cov-*) go recursively;
 *  files are unlinked plain. A candidate that vanished since the scan
 *  throws here and is collected by the caller. */
function removeCandidate(path: string): void {
  const st = lstatSync(path);
  if (st.isDirectory()) {
    rmSync(path, { recursive: true });
    return;
  }
  rmSync(path);
}

function classBytes(cls: ScratchClass): number {
  return cls.candidates.reduce((sum, e) => sum + e.bytes, 0);
}

function printPlan(scan: ScratchScan, verbose: boolean): void {
  for (const cls of scan.classes) {
    raw(`   ${cls.name}: ${cls.candidates.length} file(s), ${humanBytes(classBytes(cls))}`);
    if (!verbose) continue;
    for (const e of cls.candidates) {
      raw(`     ${e.path}`);
    }
  }
  raw(`   total: ${scan.totalCandidateCount} file(s), ${humanBytes(scan.totalCandidateBytes)}`);
}

interface MachinePayloadOpts {
  scan: ScratchScan;
  apply: boolean;
  freedBytes: number;
  freedCount: number;
  failures: DeleteFailure[];
}

/** Machine payload (single object record; renderRecords serializes per
 *  --json/--toml/--emoji). Same facts as the old --json-only payload. */
function machinePayload(
  { scan, apply, freedBytes, freedCount, failures }: MachinePayloadOpts,
): Record<string, unknown> {
  return {
    root: scan.root,
    apply,
    totalCandidateBytes: scan.totalCandidateBytes,
    totalCandidateCount: scan.totalCandidateCount,
    totalBytes: scan.totalBytes,
    oldestMtimeMs: scan.oldestMtimeMs,
    classes: scan.classes.map((cls) => ({
      name: cls.name,
      candidateCount: cls.candidates.length,
      candidateBytes: classBytes(cls),
      candidates: cls.candidates,
      keepCount: cls.keep.length,
    })),
    ...(apply ? { freedBytes, freedCount, failures } : {}),
  };
}

/** 🧹 per prunable class + count, plus the total — one line. */
function cleanEmoji(record: Record<string, unknown> | unknown): string {
  const rec = record as {
    totalCandidateCount: number;
    classes: Array<{ name: string; candidateCount: number; }>;
  };
  const perClass = rec.classes
    .filter((cls) => cls.candidateCount > 0)
    .map((cls) => `🧹 ${cls.name}: ${cls.candidateCount}`);
  perClass.push(`🧹 total: ${rec.totalCandidateCount}`);
  return perClass.join(" · ");
}

/** Apply the plan: delete every candidate, collect (never abandon on)
 *  failures, keep the freed accounting exact even when some deletions
 *  fail. Returns the collected failures. */
function applyPlan(
  scan: ScratchScan,
): {
  freedBytes: number;
  freedCount: number;
  failures: DeleteFailure[];
  perClass: Map<string, { bytes: number; count: number; }>;
} {
  const failures: DeleteFailure[] = [];
  let freedBytes = 0;
  let freedCount = 0;
  const perClass = new Map<string, { bytes: number; count: number; }>();
  for (const cls of scan.classes) {
    let bytes = 0;
    let count = 0;
    for (const e of cls.candidates) {
      try {
        removeCandidate(e.path);
        freedBytes += e.bytes;
        freedCount++;
        bytes += e.bytes;
        count++;
      } catch (err) {
        failures.push({
          path: e.path,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    perClass.set(cls.name, { bytes, count });
  }
  return { freedBytes, freedCount, failures, perClass };
}

export async function clean(args: string[], config: WorktreeConfig): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }
  const opts = parseArgs(args);
  const scratch = config.settings.scratch;
  const root = join(config.worktreeRoot, scratch.root);
  // scanScratch itself zero-scans a missing root, so the same code path
  // serves missing and empty scratchpads.
  const scan = scanScratch(root, {
    tmpMaxAgeDays: scratch.tmpMaxAgeDays,
    lcovKeepLatest: scratch.lcovKeepLatest,
    jscpdMaxAgeDays: scratch.jscpdMaxAgeDays,
    checkReportKeep: scratch.checkReportKeep,
  });

  if (opts.format === "human" && !existsSync(root)) {
    log("info", `no scratchpad at ${root} — nothing to clean`);
    return;
  }

  if (!opts.apply) {
    const drySummary = `dry-run: ${scan.totalCandidateCount} artifact(s), ${
      humanBytes(scan.totalCandidateBytes)
    }`;
    activeRun()?.outcome({ clean: drySummary });
    if (opts.format !== "human") {
      raw(
        renderRecords(
          machinePayload({ scan, apply: false, freedBytes: 0, freedCount: 0, failures: [] }),
          opts.format,
          {
            emoji: cleanEmoji,
          },
        ),
      );
    } else {
      printPlan(scan, opts.verbose);
      log("info", "Dry-run only — pass --apply to delete these artifacts");
    }
    outcomeLine(true, drySummary);
    return;
  }

  const applied = applyPlan(scan);
  const { freedBytes, freedCount, failures } = applied;
  const summary = `freed ${humanBytes(applied.freedBytes)} across ${applied.freedCount} artifact(s)`
    + (applied.failures.length > 0 ? ` (${applied.failures.length} failed)` : "");
  activeRun()?.outcome({ clean: summary });
  if (opts.format !== "human") {
    raw(renderRecords(
      machinePayload({ scan, apply: true, freedBytes, freedCount, failures }),
      opts.format,
      { emoji: cleanEmoji },
    ));
  } else {
    for (const cls of scan.classes) {
      const stat = applied.perClass.get(cls.name);
      if (!stat || stat.count === 0) continue;
      raw(`   ${cls.name}: freed ${humanBytes(stat.bytes)} across ${stat.count} file(s)`);
    }
    log("success", summary);
  }
  if (applied.failures.length > 0) {
    // log() routes to stderr even under --json — the JSON payload stays
    // the only stdout content. exitCode (not exit) lets the run record
    // and ledger finalize normally.
    for (const f of applied.failures) {
      log("error", `failed to delete ${f.path}: ${f.error}`);
    }
    process.exitCode = 1;
    outcomeLine(false, summary);
  } else {
    outcomeLine(true, summary);
  }
}
