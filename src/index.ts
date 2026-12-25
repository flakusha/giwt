// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

// size-allow: 300
/**
 * giwt public API — the stable surface external components should import.
 *
 * Consumers:
 *   - Programmatic use: `import { loadConfig, runSync } from "giwt"`
 *     (or the relative deep path `<repo>/src/index.ts` from a sibling
 *     checkout, e.g. `bun run scripts/worktree` in loop-lore).
 *   - CLI execution stays `src/cli.ts` (package.json `bin`), which is a
 *     thin consumer of this module's `main`.
 *
 * Only add exports here deliberately: everything re-exported becomes a
 * compatibility promise for external callers.
 *
 * Trust boundary: library consumers invoking giwt runners execute
 * git/annex/transfer commands in-process with the caller's privileges.
 * Every git/annex mutation path exported here routes through the
 * classifier contract (`classifyGit`, err-closed)
 * — never a raw spawn.
 */

// CLI entry (direct execution / embedding)
export { main } from "./cli";

// Unified logger
export {
  colorize,
  log,
  type OutputFormat,
  raw,
  section,
  setLogLevel,
  setOutputFormat,
} from "./utils/output";
export type { LogLevel } from "./utils/output";

// Layered settings (defaults < ~/.config/giwt/config.toml < giwt.toml < env)
export { loadSettings } from "./utils/settings";
export type { GiwtSettings, SettingsPaths } from "./utils/settings";

// Resolved worktree configuration
export {
  branchToPath,
  ledgerDirOf,
  linkWorktreeCredentials,
  loadConfig,
  resolveBranch,
} from "./utils/config";
export type { WorktreeConfig } from "./utils/config";
export { discoverWorktreeDirs } from "./utils/worktree-discovery";

// Agent ledger (shared .ledger.jsonl)
export {
  appendCommitOutcome,
  appendGripe,
  appendLedger,
  extractSayArgs,
  finishRecord,
  LEDGER_DUMP_DEFAULT,
  LEDGER_MAX_MSG,
  LEDGER_MAX_RECORDS,
  legacyLedgerDirOf,
  printRecentLedger,
  readLedger,
  truncateMsg,
} from "./utils/ledger";
export type { LedgerOutcome, LedgerRecord, SayArgs } from "./utils/ledger";

// Ledger schema v2 core (pure primitives; writers now emit v2 via newRecord).
export {
  formatRecord,
  LEDGER_FILENAME,
  LEDGER_SCHEMA_VERSION,
  newRecord,
  normalizeRecord,
  parseLedgerTail,
} from "./utils/ledger-core";
export type {
  LedgerError,
  LedgerReadState,
  LedgerRecordAny,
  LedgerRecordV1,
  LedgerRecordV2,
  LedgerState,
} from "./utils/ledger-core";

// Run records (<repoRoot>/.tmp/giwt/runs/ — they must survive worktree removal)
export {
  activeRun,
  beginRun,
  finishActiveRun,
  formatOutcome,
  listRuns,
  readRunEvents,
} from "./utils/runlog";
export type { RunEvent, RunMeta, RunOutcome, RunRecorder, SyncOutcome } from "./utils/runlog";

// Ticket-index sync (`.plan/tickets/index.json` reconciliation)
export { runSync } from "./tickets/sync-index";
export type { SyncOptions, SyncSummary } from "./tickets/sync-index";
export type { SyncReport } from "./tickets/sync-ticket";

// Plan tooling (.plan/ validation, code-map, backlog-sync, docs, links)
export {
  CHECK_IDS,
  checkExitCode,
  parseBiomeOutput,
  parseEslintJson,
  parseJscpdReport,
  parseKnipIssues,
  parseOxlintJson,
  parseTestOutput,
  parseTscOutput,
  runDoctorChecks,
} from "./doctor/check";
export type {
  CheckFinding,
  CheckId,
  CheckResult,
  CheckSeverity,
  CloneFinding,
  DoctorCheckOptions,
  DoctorCheckReport,
  KnipFinding,
  LintFinding,
  SpawnFn,
  TestFailure,
  TodoMatch,
  TscError,
} from "./doctor/check";
export { hasTestFiles, scanLeaks } from "./doctor/leaks";
export type { LeakMatch, LeakOpener } from "./doctor/leaks";
export {
  applyFixes as applyBacklogFixes,
  reconcile as reconcileBacklog,
} from "./plan/backlog-sync";
export type { FileMapRow, FixReport, SyncResult as BacklogSyncResult } from "./plan/backlog-sync";
export { checkFile, collectLinks, resolveTarget, runLinkCheck } from "./plan/check-links";
export type { BrokenLink, LinkCheckResult, OrphanTaskRef } from "./plan/check-links";
export { buildMap, findOwners, findStale, readMap, verifyFresh, writeMap } from "./plan/code-map";
export type { CodeMap, RefEntry, ScanSource } from "./plan/code-map";
export { collectEpics, genDocs, generateIndex, parseEpic } from "./plan/gen-docs";
export type { Epic } from "./plan/gen-docs";
export {
  extractComments,
  extractDocRefs,
  extractSrcRefs,
  stripMarkdownCode,
} from "./plan/src-refs";
export type { DocRef, SrcRef } from "./plan/src-refs";
export { ALL_GATES, FIXABLE_GATES, runValidate } from "./plan/validate";
export type {
  Finding,
  GateName,
  GateResult,
  ValidateOptions,
  ValidateResult,
} from "./plan/validate";

// Plan metadata projection + reporting (ported from loop-lore scripts/plan)
export { splitEpicCandidates } from "./plan/epic-candidates";
export { canonicalIndexOrder, projectIndex } from "./plan/index-projection";
export type { IndexEntryLike } from "./plan/index-projection";
export {
  applyRewrites,
  fieldLines,
  normalizeEpicRef,
  planFile,
  relatedRefs,
} from "./plan/metadata-fields";
export type { FieldLine, FilePlan, PlanRewrite } from "./plan/metadata-fields";
export { normalizePlanMetadata } from "./plan/metadata-normalize";
export type { NormalizePlanOptions, NormalizePlanResult } from "./plan/metadata-normalize";
export { declaredTags, orphanBindings, orphanTags, type PlanIndex } from "./plan/orphan-detect";
export { aggregate, byEpic, byTag, danglingRelated } from "./plan/report-queries";
export type { Aggregate } from "./plan/report-queries";
export { checkOrphans } from "./plan/validate/orphan-gate";

// Plan interconnect (producer/consumer/sibling graph over .plan/ + src/;
// FEAT-plan-links-derive-and-validate-producers-consumers-siblings)
export {
  buildInterconnect,
  edgesTouching,
  findNode,
  interconnectOutputs,
  nodeReport,
  renderInterconnectJson,
  renderInterconnectMd,
  resolveRef,
  siblingsOf,
  whoConsumes,
  whoProduces,
  writeInterconnectFiles,
} from "./plan/interconnect";
export type {
  InterconnectEdge,
  InterconnectFinding,
  InterconnectGraph,
  InterconnectNode,
  InterconnectOptions,
  InterconnectOutputs,
  InterconnectSrcNode,
  NodeReport,
} from "./plan/interconnect";

// History & weave audit detectors (src/audit/) — pure libraries returning
// structured findings. Wired into `giwt history audit` (fingerprint),
// `giwt history resurrected`, and `giwt history weave`.
export type { ChangeKind, FingerprintEntry } from "./audit/diff-tree";
export {
  commitFingerprint,
  duplicateCommitFinding,
  findAppliedDuplicates,
} from "./audit/fingerprint";
export type {
  CommitFingerprint,
  DuplicateScanOptions,
  FingerprintMatch,
} from "./audit/fingerprint";
export { scanResurrectedFiles } from "./audit/resurrected";
export type { ResurrectedScanOptions } from "./audit/resurrected";
export type {
  AuditDetector,
  AuditEvidence,
  AuditFinding,
  AuditReason,
  AuditSeverity,
} from "./audit/types";
export { scanWeaveDamage } from "./audit/weave";
export type { WeaveScanOptions } from "./audit/weave";

// File-size check (re-exported from scripts/ for public API consumers)
export {
  countContentLines,
  exceedsSizeAllow,
  findOverBudget,
  formatSizeReport,
  sizeAllowFor,
} from "./utils/check-file-size";
export type { SizeFinding } from "./utils/check-file-size";

// GPG agent cache management (cold→warm helper for agent-harness callers)
export {
  effectiveCacheTtl,
  probeCachedPassphrase,
  warmAgentCache,
  warmCacheViaPassphrase,
} from "./utils/gpg-cache";
export type {
  CacheProbe,
  WarmAgentCacheOptions,
  WarmAgentCacheResult,
  WarmAgentCacheVia,
} from "./utils/gpg-cache";

// Backup + annex seams (FEAT-programmatic-api-surface-for-backup-and-annex-seams)
// Dump lane entry (transactional runner) and its record types.
export { previewDump, runDump, STAGING_PREFIX } from "./backup/dump";
export type {
  DumpOptions,
  DumpPreviewRow,
  DumpRecord,
  DumpRunResult,
  ResolvedTarget,
} from "./backup/dump";
// tar plan types travel with the dump lane.
export type { TarPlan } from "./backup/tarball";
// Verify replay verdicts.
export type { TargetVerdict, VerifyVerdict } from "./backup/verdict";
export { verifyRoot } from "./backup/verify";
// Orchestrate runners (status/schedule/remote).
export { runRemoteCommand, runScheduleCommand, runStatusCommand } from "./backup/orchestrate";
export type { RemoteOptions, ScheduleOptions, StatusOptions } from "./backup/orchestrate";
// State-ledger readers + staleness verdicts (writer stays internal).
export {
  lastSuccessMs,
  lastSuccessRow,
  parseDuration,
  readState,
  stalenessAlert,
  stalenessVerdict,
  successes,
} from "./backup/state";
export type { BackupEvent, BackupKind, BackupType, StalenessVerdict } from "./backup/state";
// Read-only annex inventory.
export { annexCounts } from "./backup/annex-status";
export type { AnnexCounts } from "./backup/annex-status";
// Git-invocation classifier: options-object wrapper + verdict types.
export { classifyGit } from "./git/policy";
export type { ClassifyGitArgs, ClassifyOptions, GitPolicyLists, GitVerdict } from "./git/policy";
// Jujutsu/pijul invocation classifiers (parallel policy gates to the git one).
export { classifyJj } from "./jj/policy";
export type { JjPolicyLists, JjVerdict } from "./jj/policy";
export { classifyPijul } from "./pijul/policy";
export type { PijulPolicyLists, PijulVerdict } from "./pijul/policy";
