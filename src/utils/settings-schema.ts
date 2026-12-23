// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * TOML key schema, expected types, and type checking for giwt settings,
 * split out of settings.ts for size. Re-exported from settings.ts.
 */

import { VCS_BACKENDS, VCS_UNIMPLEMENTED_BACKENDS, vcsBackendRefusal } from "../vcs/types";
import { type GiwtSettings } from "./settings";

/** snake_case TOML keys → camelCase settings keys, per section. */
export const SCHEMA: Record<keyof GiwtSettings, Record<string, string>> = {
  branches: { protected: "protected", root: "root" },
  paths: {
    tree: "tree",
    ledger_dir: "ledgerDir",
    tickets: "tickets",
    plan: "planDir",
    runlog: "runlog",
    check_report: "checkReport",
  },
  commands: { check: "check", test: "test", diff_base: "diffBase" },
  doctor: {
    jobs: "jobs",
    timeout_ms: "timeoutMs",
    memory_budget_mb: "memoryBudgetMb",
    scratchpad_warn_mb: "scratchpadWarnMb",
    scratchpad_error_mb: "scratchpadErrorMb",
    scratchpad_orphan_warn: "scratchpadOrphanWarn",
    scratchpad_oldest_warn_days: "scratchpadOldestWarnDays",
  },
  audit: { linearity: "linearity", patch_ids: "patchIds", max_findings: "maxFindings" },
  runlog: { max_runs: "maxRuns" },
  output: { format: "format", stream_tail: "streamTail", color: "color" },
  scratch: {
    tmp_max_age_days: "tmpMaxAgeDays",
    lcov_keep_latest: "lcovKeepLatest",
    jscpd_max_age_days: "jscpdMaxAgeDays",
    check_report_keep: "checkReportKeep",
    root: "root",
  },
  tmp: { root: "root", prefixes: "prefixes", max_age_hours: "maxAgeHours" },
  verify: { scripts: "scripts", timeout_ms: "timeoutMs" },
  backup: {
    root: "root",
    targets: "targets",
    keep_daily: "keepDaily",
    keep_weekly: "keepWeekly",
    keep_monthly: "keepMonthly",
    timeout_ms: "timeoutMs",
    allow_root_owned: "allowRootOwned",
    allow_remote_delete: "allowRemoteDelete",
  },
  status: { aliases: "aliases" },
  plan: { interconnect: "interconnect" },
  intercom: {
    backend: "backend",
    fixed_archive_days: "fixedArchiveDays",
    lane_stale_days: "laneStaleDays",
    event_keep: "eventKeep",
    fingerprint_ledger: "fingerprintLedger",
  },
  git: {
    rtk: "rtk",
    safe: "safe",
    allow: "allow",
    deny: "deny",
    classify: "classify",
    config_writes: "configWrites",
  },
  vcs: { backend: "backend" },
  jj: { safe: "safe", allow: "allow", deny: "deny" },
  pijul: { safe: "safe", allow: "allow", deny: "deny" },
};

export const EXPECTED: Record<
  keyof GiwtSettings,
  Record<string, "string[]" | "string" | "number" | "boolean" | "map">
> = {
  branches: { protected: "string[]", root: "string" },
  paths: {
    tree: "string",
    ledgerDir: "string",
    tickets: "string",
    planDir: "string",
    runlog: "string",
    checkReport: "string",
  },
  commands: { check: "string", test: "string", diffBase: "boolean" },
  doctor: {
    jobs: "number",
    timeoutMs: "number",
    memoryBudgetMb: "number",
    scratchpadWarnMb: "number",
    scratchpadErrorMb: "number",
    scratchpadOrphanWarn: "number",
    scratchpadOldestWarnDays: "number",
  },
  audit: { linearity: "string", patchIds: "boolean", maxFindings: "number" },
  runlog: { maxRuns: "number" },
  output: { format: "string", streamTail: "number", color: "string" },
  scratch: {
    tmpMaxAgeDays: "number",
    lcovKeepLatest: "number",
    jscpdMaxAgeDays: "number",
    checkReportKeep: "number",
    root: "string",
  },
  tmp: { root: "string", prefixes: "string[]", maxAgeHours: "number" },
  verify: { scripts: "string[]", timeoutMs: "number" },
  backup: {
    root: "string",
    targets: "string[]",
    keepDaily: "number",
    keepWeekly: "number",
    keepMonthly: "number",
    timeoutMs: "number",
    allowRootOwned: "boolean",
    allowRemoteDelete: "boolean",
  },
  status: { aliases: "map" },
  plan: { interconnect: "boolean" },
  intercom: {
    backend: "string",
    fixedArchiveDays: "number",
    laneStaleDays: "number",
    eventKeep: "number",
    fingerprintLedger: "boolean",
  },
  git: {
    rtk: "string",
    safe: "string[]",
    allow: "string[]",
    deny: "string[]",
    classify: "string",
    configWrites: "string",
  },
  vcs: { backend: "string" },
  jj: { safe: "string[]", allow: "string[]", deny: "string[]" },
  pijul: { safe: "string[]", allow: "string[]", deny: "string[]" },
};

export type TomlValue = string | number | boolean | TomlValue[] | { [k: string]: TomlValue; };

const LINEARITY_MODES = ["auto", "require-linear", "allow-merges"];
const CONFIG_WRITES_MODES = ["allow", "refuse"];
const INTERCOM_BACKENDS = ["jsonl", "pijul"];

/**
 * Closed-set gates for string enum settings — checkType only sees "string",
 * so the allowed values are enforced after the full merge. A wrong-typed
 * enum value must not reach its consumer (audit detectors, config funnel).
 */
export function checkEnumSettings(settings: GiwtSettings): void {
  const linearity = settings.audit.linearity as string;
  if (!LINEARITY_MODES.includes(linearity)) {
    throw new Error(
      `[audit] linearity: unknown value "${linearity}" (want auto | require-linear | allow-merges)`,
    );
  }
  const configWrites = settings.git.configWrites as string;
  if (!CONFIG_WRITES_MODES.includes(configWrites)) {
    throw new Error(`[git] config_writes: unknown value "${configWrites}" (want allow | refuse)`);
  }
  const backend = settings.intercom.backend as string;
  if (!INTERCOM_BACKENDS.includes(backend)) {
    throw new Error(`[intercom] backend: unknown value "${backend}" (want jsonl | pijul)`);
  }
  const vcsBackend = settings.vcs.backend as string;
  if (!(VCS_BACKENDS as readonly string[]).includes(vcsBackend)) {
    throw new Error(`[vcs] backend: unknown value "${vcsBackend}" (want git | jj | pijul)`);
  }
  if ((VCS_UNIMPLEMENTED_BACKENDS as readonly string[]).includes(vcsBackend)) {
    throw new Error(vcsBackendRefusal(vcsBackend));
  }
}

export interface CheckTypeOpts {
  section: keyof GiwtSettings;
  key: string;
  displayKey: string;
  value: TomlValue;
  source: string;
}

export function checkType({ section, key, displayKey, value, source }: CheckTypeOpts): void {
  const expect = EXPECTED[section][key];
  const ok = expect === "string[]"
    ? Array.isArray(value) && value.every((v) => typeof v === "string")
    : expect === "number"
    ? typeof value === "number" && Number.isFinite(value)
    : expect === "boolean"
    ? typeof value === "boolean"
    : expect === "map"
    ? typeof value === "object" && value !== null && !Array.isArray(value)
      && Object.values(value).every((v) => typeof v === "string")
    : typeof value === "string";
  if (!ok) {
    throw new Error(
      `${source}: ${section}.${displayKey} must be ${expect} (got ${
        Array.isArray(value) ? "array" : typeof value
      })`,
    );
  }
}
