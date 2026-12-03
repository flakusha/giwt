<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: cross-repo fingerprint ledger

**Status:** Done
**Priority:** low
**Effort:** Medium
**Epic:** epic-ledger-redesign.md
**Tags:** history, intercom, dedupe
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Opt-in shared ledger of rename-insensitive commit fingerprints so duplicate work is detectable across local repos; reuse the intercom state root and `src/audit/fingerprint.ts`.

**Context:** Research: .tmp/research/next-tooling-areas.md §2 (duplicate detection across repos; the fingerprint is currently local-only). `src/audit/fingerprint.ts:47-142` computes path-free fingerprints; `src/intercom/store.ts:54-65` already provides a project-keyed durable state root.

**Acceptance Criteria:**

- [x] Opt-in per repo (config flag, default off) appends a path-free fingerprint hash for each commit to a project-keyed ledger under the intercom state root; no commit content or paths leave the repo.
- [x] `giwt history dedupe --across <dir> [--json]` reports commits whose fingerprint hash is present in another project's ledger, with source project key and commit sha; read-only.
- [x] One deterministic test in `src/history/` or `src/commands/history.test.ts` covers a cross-repo match and the default-off behaviour.

git issue: 5241587
**Resolved:** 2026-12-03T08:08:40.403Z Implemented in commit 5b37eac: opt-in [intercom] fingerprint_ledger flag, path-free ledger, read-only history dedupe --across, cross-repo/default-off tests; 94 targeted tests pass.
