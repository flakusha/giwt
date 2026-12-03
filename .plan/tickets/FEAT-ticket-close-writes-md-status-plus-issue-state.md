<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: ticket close writes md status plus issue state

**Status:** Done
**Priority:** Medium
**Effort:** Small
**Epic:** epic-plan-tooling.md
**Tags:** ticket
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

giwt state only flips git-issue state; nothing updates the md Status line, ticks acceptance boxes, or appends a resolution note. Recurring scratch need: update-tickets batch-closes with Status plus ticks plus note, close-ticket5 single-ticket close. Acceptance: one command closing a ticket end to end (md Status, acceptance ticks, resolution note, issue state) for one or many ids.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
**Resolved:** 2026-10-01T02:12:54.284Z shipped in 38b44a5 on feat/new-tickets
