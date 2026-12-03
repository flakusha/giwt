<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: detect title drift between ticket filename slug and H1

**Status:** Done
**Priority:** Medium
**Effort:** Small
**Epic:** epic-plan-tooling.md
**Tags:** validate
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** New finding comparing ticket filename slug vs H1 title vs index title; report mismatches at warn level. Existing reclassification-drift logic in sync-reconcile-checks.ts stays untouched. Mirror: loop-lore title-drift mirror (issue 6e93118). **Context:** G5 in .tmp/research/giwt-md-json-roundtrip-gaps-2026-11-26.md. **Acceptance Criteria:** slug/H1/index mismatches reported as warn findings; truncation-tolerant slug compare; corpus smoke passes.
