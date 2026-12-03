<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FIX: wire planDir setting into plan command

**Status:** Done
**Priority:** Medium
**Effort:** Small
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability
**Epic:** epic-plan-tooling.md

**Summary:**

--priority

**Context:**

This ticket landed without a recorded context: the body carries only the `--priority`
placeholder, and neither git history nor the linked git issue preserved any prose.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
