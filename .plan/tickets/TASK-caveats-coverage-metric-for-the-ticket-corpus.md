<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: caveats coverage metric for the ticket corpus

**Status:** Done
**Priority:** Medium
**Effort:** Small
**Epic:** epic-plan-tooling.md
**Tags:** validate
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** New gate output reporting percent of tickets carrying an Acceptance Criteria-adjacent caveats declaration across the whole corpus (repo-wide, not diff-scoped). Read-only metric, never fails. Mirror: loop-lore TASK-caveats-coverage-metric-for-the-ticket-corpus (issue 87ceebb). **Context:** G9 in .tmp/research/giwt-md-json-roundtrip-gaps-2026-11-26.md. **Acceptance Criteria:** validate output carries the coverage metric; full-scan only; zero new errors on the corpus.
