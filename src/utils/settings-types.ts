// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Pure settings data: the {@link GiwtSettings} shape and its defaults.
 * Split from settings.ts (loading/merging/env layer) to keep both halves
 * under the file-size budget; re-exported from settings.ts so every
 * existing `from "./settings"` import keeps working.
 */

import { type VcsBackendName } from "../vcs/types";
import { DEFAULT_SCRATCH_CONFIG, DEFAULT_SCRATCHPAD_THRESHOLDS } from "./scratch";
import { DEFAULT_TMP_OPTIONS } from "./tmpscan";

/** Linearity policy for `giwt history audit` ([audit] linearity). */
export type AuditLinearity = "auto" | "require-linear" | "allow-merges";

/** Policy for giwt's own lifecycle git-config writes ([git] config_writes). */
export type ConfigWritesMode = "allow" | "refuse";

/** Event-stream storage engine for `giwt intercom` ([intercom] backend). */
export type IntercomBackend = "jsonl" | "pijul";

export interface GiwtSettings {
  branches: { protected: string[]; root: string; };
  paths: {
    tree: string;
    ledgerDir: string;
    tickets: string;
    planDir: string;
    runlog: string;
    checkReport: string;
  };
  commands: { check: string; test: string; diffBase: boolean; };
  doctor: {
    jobs: number;
    timeoutMs: number;
    /** MB of memory the doctor pool may assume. 0 = auto (OS free memory). */
    memoryBudgetMb: number;
    scratchpadWarnMb: number;
    scratchpadErrorMb: number;
    scratchpadOrphanWarn: number;
    scratchpadOldestWarnDays: number;
  };
  audit: { linearity: AuditLinearity; patchIds: boolean; maxFindings: number; };
  runlog: { maxRuns: number; };
  output: { format: string; streamTail: number; color: string; };
  scratch: {
    tmpMaxAgeDays: number;
    lcovKeepLatest: number;
    jscpdMaxAgeDays: number;
    checkReportKeep: number;
    root: string;
  };
  tmp: { root: string; prefixes: string[]; maxAgeHours: number; };
  verify: {
    /** Repo-root-relative glob-ish patterns (or plain directories) for
     *  verify/probe scripts; empty = convention defaults (.tmp/verify*,
     *  scripts/verify*). */
    scripts: string[];
    /** Per-script subprocess budget (ms); mirrors [doctor] timeout_ms. */
    timeoutMs: number;
  };
  backup: {
    /** Archive root; relative paths resolve against the repo root. */
    root: string;
    /** Default dump targets (repo-root-relative paths; "." = whole repo). */
    targets: string[];
    keepDaily: number;
    keepWeekly: number;
    keepMonthly: number;
    /** Per-tool subprocess budget for tar/zstd/sqlite3 (ms). */
    timeoutMs: number;
    /** Allow dumping root-owned target paths (default refuse). */
    allowRootOwned: boolean;
    /** Two-key gate for server-side deletion: also requires --prune. */
    allowRemoteDelete: boolean;
  };
  status: { aliases: Record<string, string>; };
  plan: { interconnect: boolean; };
  intercom: {
    backend: IntercomBackend;
    fixedArchiveDays: number;
    laneStaleDays: number;
    eventKeep: number;
    fingerprintLedger: boolean;
  };
  git: {
    rtk: string;
    safe: string[];
    allow: string[];
    deny: string[];
    classify: string;
    configWrites: ConfigWritesMode;
  };
  jj: { safe: string[]; allow: string[]; deny: string[]; };
  pijul: { safe: string[]; allow: string[]; deny: string[]; };
  vcs: { backend: VcsBackendName; };
}

export const DEFAULT_SETTINGS: GiwtSettings = {
  branches: { protected: ["master", "main", "stg", "dev"], root: "dev" },
  paths: {
    tree: "tree",
    ledgerDir: "",
    tickets: ".plan/tickets",
    planDir: ".plan",
    runlog: ".tmp/giwt",
    checkReport: ".tmp/check-report.json",
  },
  commands: { check: "bun run check", test: "bun run test:unit", diffBase: true },
  doctor: {
    jobs: 1,
    timeoutMs: 120_000,
    memoryBudgetMb: 0,
    scratchpadWarnMb: DEFAULT_SCRATCHPAD_THRESHOLDS.warnMb,
    scratchpadErrorMb: DEFAULT_SCRATCHPAD_THRESHOLDS.errorMb,
    scratchpadOrphanWarn: DEFAULT_SCRATCHPAD_THRESHOLDS.orphanWarn,
    scratchpadOldestWarnDays: DEFAULT_SCRATCHPAD_THRESHOLDS.oldestWarnDays,
  },
  audit: { linearity: "auto", patchIds: true, maxFindings: 200 },
  runlog: { maxRuns: 200 },
  output: { format: "simple", streamTail: 25, color: "auto" },
  scratch: { ...DEFAULT_SCRATCH_CONFIG, root: ".tmp" },
  tmp: {
    root: "/tmp",
    prefixes: DEFAULT_TMP_OPTIONS.prefixes,
    maxAgeHours: DEFAULT_TMP_OPTIONS.maxAgeHours,
  },
  verify: { scripts: [], timeoutMs: 120_000 },
  backup: {
    root: ".backups",
    targets: [],
    keepDaily: 7,
    keepWeekly: 4,
    keepMonthly: 12,
    timeoutMs: 600_000,
    allowRootOwned: false,
    allowRemoteDelete: false,
  },
  status: { aliases: {} },
  plan: { interconnect: true },
  intercom: {
    backend: "jsonl",
    fixedArchiveDays: 14,
    laneStaleDays: 30,
    eventKeep: 1000,
    fingerprintLedger: false,
  },
  git: { rtk: "auto", safe: [], allow: [], deny: [], classify: "builtin", configWrites: "allow" },
  jj: { safe: [], allow: [], deny: [] },
  pijul: { safe: [], allow: [], deny: [] },
  vcs: { backend: "git" },
};
