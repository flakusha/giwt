<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: copy ticket files between worktrees

**Status:** Done
**Priority:** Medium
**Effort:** Medium
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability
**Epic:** epic-plan-tooling.md

**Summary:**

No command copies resolved ticket md bodies from one checkout to another; agents hand-roll copy scripts. Recurring scratch need: copy-tickets copies resolved md bodies from dev checkout into a worktree plan dir. Acceptance: one command copying named tickets between repo root and a worktree, refusing on unmerged state.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
**Resolved:** 2026-10-01T02:12:54.054Z shipped in 38b44a5 on feat/new-tickets
