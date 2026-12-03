<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: plan status per-ticket Status plus checkbox rollup

**Status:** Done
**Priority:** Medium
**Effort:** Medium
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability
**Epic:** epic-plan-tooling.md

**Summary:**

giwt plan status shows counts (tickets, epics, backlog) but never reads per-ticket Status lines or acceptance checkboxes. Recurring scratch need: ticket-status batch-extracts Status plus checkboxes from ticket slugs. Acceptance: plan status flag or subcommand printing per-ticket Status plus unticked acceptance count.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
**Resolved:** 2026-10-01T02:12:54.114Z shipped in 38b44a5 on feat/new-tickets
