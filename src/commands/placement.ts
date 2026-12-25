// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement migrate|repair|move` — migrate copies state files to the
 * target ledger dir under lock (verified, marker + ledger archive; source
 * never deleted). Default migrate is dry-run. Ledger-visible: the auto
 * ledger line records the invocation (not LEDGER_SILENT_COMMANDS).
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { ledgerDirOf, type WorktreeConfig } from "../utils/config";
import { getWorktrees } from "../utils/git";
import { tryAcquireLedgerLock } from "../utils/ledger-lock";
import { log, outcomeLine, raw } from "../utils/output";
import { runIncoming } from "./placement-incoming";
import { runMove } from "./placement-move";
import { runRepair } from "./placement-repair";
import {
  archiveLedgerIfCopied,
  atomicWrite,
  decideState,
  describeState,
  isInside,
  nextArchivePath,
  placementWarnings,
  resolveLedgerTargetDir,
  STATE_FILES,
  stateInfo,
} from "./placement-state";

const USAGE = "usage: giwt placement migrate [--apply] [--ledger-dir <path>]";

interface ParsedArgs {
  apply: boolean;
  ledgerDir?: string;
}

function failUsage(message: string): null {
  log("error", message);
  log("error", USAGE);
  return null;
}

function parseArgs(args: string[]): ParsedArgs | null {
  const rest = [...args];
  if (rest[0] !== "migrate") {
    return failUsage(
      `unknown subcommand '${rest[0] ?? ""}' (expected: migrate, repair, move, incoming)`,
    );
  }
  rest.shift();
  let apply = false;
  let ledgerDir: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--ledger-dir") {
      const value = rest[++i];
      if (value === undefined) return failUsage("--ledger-dir requires a path");
      ledgerDir = value;
    } else if (arg.startsWith("--ledger-dir=")) {
      ledgerDir = arg.slice("--ledger-dir=".length);
    } else {
      return failUsage(`unknown flag '${arg}'`);
    }
  }
  return { apply, ...(ledgerDir !== undefined ? { ledgerDir } : {}) };
}

async function runMigrate(parsed: ParsedArgs, config: WorktreeConfig): Promise<void> {
  const sourceDir = ledgerDirOf(config);
  const targetDir = resolveLedgerTargetDir(parsed.ledgerDir, config);
  const alreadyMigrated = resolve(sourceDir) === resolve(targetDir);
  const legacyTree = resolve(config.repoRoot, "tree");

  let worktrees: { path: string; branch: string; }[] = [];
  try {
    worktrees = (await getWorktrees(config.repoRoot)).map((w) => ({
      path: w.path,
      branch: w.branch.replace(/^refs\/heads\//, ""),
    }));
  } catch { /* report still stands without porcelain */ }

  const bucket = (path: string): string => {
    if (resolve(path) === resolve(config.repoRoot)) return "main";
    if (isInside(path, legacyTree)) return "legacy-tree";
    if (isInside(path, config.treeDir)) return "treeDir";
    return "elsewhere";
  };

  raw("placement migrate report");
  raw(`treeDir: ${config.treeDir}`);
  raw(`ledgerDir (source): ${sourceDir}`);
  raw(`ledgerDir (target): ${targetDir}`);
  raw(`mode: ${parsed.apply ? "--apply" : "dry-run"}`);
  raw("worktrees:");
  if (worktrees.length === 0) raw("  (none)");
  for (const wt of worktrees) raw(`  [${bucket(wt.path)}] ${wt.branch || "(detached)"} ${wt.path}`);
  raw(`state at source (${sourceDir}):`);
  for (const name of STATE_FILES) raw(`  ${describeState(name, stateInfo(sourceDir, name))}`);
  raw(`state at target (${targetDir}):`);
  for (const name of STATE_FILES) raw(`  ${describeState(name, stateInfo(targetDir, name))}`);
  for (const w of placementWarnings(config)) raw(`warning: ${w}`);

  const legacyWorktrees = worktrees.filter((wt) => bucket(wt.path) === "legacy-tree");
  raw("plan:");
  if (alreadyMigrated) {
    raw(`  already migrated: target ledger dir equals source (${sourceDir}) — nothing to do`);
  } else {
    for (const name of STATE_FILES) {
      const src = stateInfo(sourceDir, name);
      const tgt = stateInfo(targetDir, name);
      const verb = parsed.apply ? "copy" : "would copy";
      if (decideState(src, tgt) === "copy") {
        raw(`  ${verb} ${name} ${join(sourceDir, name)} -> ${join(targetDir, name)}`);
        if (name === STATE_FILES[0]) {
          raw(`  archive: ${nextArchivePath(targetDir, new Date().toISOString().slice(0, 10))}`);
        }
      } else if (decideState(src, tgt) === "refuse") {
        raw(
          `  refuse ${name}: target comparable ${tgt.comparable} > source ${src.comparable} (never clobber newer target)`,
        );
      } else {
        raw(`  skip ${name}: ${src.exists ? "target not older than source" : "missing at source"}`);
      }
    }
    raw(
      `  ${
        parsed.apply ? "copy" : "would copy"
      } state files under lock, verify tail seq + line count`,
    );
    if (parsed.apply) raw("  write marker <source>/.migrated-<UTCts> on verified success");
  }
  if (legacyWorktrees.length === 0) {
    raw("  worktree move deferred: giwt git worktree move <old> <new> per tree, then repair");
  }
  for (const wt of legacyWorktrees) {
    raw(
      `  worktree move deferred: giwt git worktree move ${wt.path} `
        + `${join(config.treeDir, basename(wt.path))} per tree, then repair`,
    );
  }

  if (alreadyMigrated) return;
  if (!parsed.apply) {
    raw("dry-run: nothing written (pass --apply to execute)");
    return;
  }

  const decisions = STATE_FILES.map((name) => ({
    name,
    action: decideState(stateInfo(sourceDir, name), stateInfo(targetDir, name)),
  }));
  const refused = decisions.filter((d) => d.action === "refuse");
  if (refused.length > 0) {
    for (const d of refused) {
      const src = stateInfo(sourceDir, d.name);
      const tgt = stateInfo(targetDir, d.name);
      log(
        "error",
        `refusing to clobber newer target ${d.name} at ${targetDir} (target comparable ${tgt.comparable} > source ${src.comparable})`,
      );
    }
    process.exitCode = 1;
    return;
  }

  let release: (() => void) | null = null;
  if (existsSync(sourceDir)) {
    release = tryAcquireLedgerLock(sourceDir);
    if (release === null) {
      log(
        "error",
        `ledger lock busy at ${sourceDir} — refusing to migrate without it (lock not bypassed)`,
      );
      process.exitCode = 1;
      return;
    }
  }
  try {
    mkdirSync(targetDir, { recursive: true });
    const copied: string[] = [];
    const skipped: string[] = [];
    for (const d of decisions) {
      if (d.action !== "copy") {
        skipped.push(d.name);
        continue;
      }
      atomicWrite(join(targetDir, d.name), readFileSync(join(sourceDir, d.name)));
      copied.push(d.name);
    }
    for (const name of copied) {
      const src = stateInfo(sourceDir, name);
      const tgt = stateInfo(targetDir, name);
      if (src.lines !== tgt.lines || src.tailSeq !== tgt.tailSeq) {
        log(
          "error",
          `verify failed for ${name}: source lines=${src.lines} seq=${src.tailSeq} != target lines=${tgt.lines} seq=${tgt.tailSeq}`,
        );
        process.exitCode = 1;
        return;
      }
    }
    // Archive only when the ledger was copied this run (see placement-state).
    let archivePath: string | null = null;
    try {
      archivePath = archiveLedgerIfCopied(
        copied,
        sourceDir,
        targetDir,
        new Date().toISOString().slice(0, 10),
      );
    } catch (e) {
      log("error", `placement migrate: archive failed: ${(e as Error).message}`);
      process.exitCode = 1;
      return;
    }
    let markerPath: string | null = null;
    if (copied.length > 0) {
      const ts = new Date().toISOString().replace(/[:.]/g, "-");
      markerPath = join(sourceDir, `.migrated-${ts}`);
      const body = [
        `target=${targetDir}`,
        ...STATE_FILES.map((name) => {
          const s = stateInfo(sourceDir, name);
          return `${name} seq=${s.tailSeq ?? "n/a"} lines=${s.lines}`;
        }),
      ].join("\n") + "\n";
      atomicWrite(markerPath, Buffer.from(body));
    }
    raw(`copied: ${copied.length > 0 ? copied.join(", ") : "(none)"}`);
    raw(`skipped: ${skipped.length > 0 ? skipped.join(", ") : "(none)"}`);
    for (const name of copied) raw(`verified: ${name} lines+tailSeq match source`);
    if (markerPath !== null) raw(`marker: ${markerPath}`);
    if (archivePath !== null) raw(`archive: ${archivePath}`);
    outcomeLine(
      true,
      copied.length > 0
        ? `placement migrate copied ${copied.length} state file(s) to ${targetDir}`
        : "placement migrate nothing to copy (targets already up to date)",
    );
  } finally {
    release?.();
  }
}

const SUBCOMMANDS: Record<string, (args: string[], config: WorktreeConfig) => Promise<void>> = {
  incoming: runIncoming,
  move: runMove,
  repair: runRepair,
};

export async function placement(args: string[], config: WorktreeConfig): Promise<void> {
  const sub = SUBCOMMANDS[args[0] ?? ""];
  if (sub) return sub(args.slice(1), config);
  const parsed = parseArgs(args);
  if (parsed === null) {
    process.exitCode = 1;
    return;
  }
  await runMigrate(parsed, config);
}
