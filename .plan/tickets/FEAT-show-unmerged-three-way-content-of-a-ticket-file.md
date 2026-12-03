<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: show unmerged three-way content of a ticket file

**Status:** Done
**Priority:** Medium
**Effort:** Medium
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability
**Epic:** epic-plan-tooling.md

**Summary:**

No command shows stage1/2/3 contents of an unmerged ticket path side by side. Recurring scratch need: inspect-ticket prints BASE/UPSTREAM/REPLAYED with diff analysis, show-upstream-tickets prints upstream version per ticket. Acceptance: one command printing the three sides plus diff verdict for a ticket path.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
**Resolved:** 2026-10-01T02:12:54.236Z shipped in 38b44a5 on feat/new-tickets
