<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: intercom conflict retry

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-intercom-next.md
**Tags:** intercom, agents
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** When a double-claim occurs, offer `--wait <ms>` that retries with backoff (reuse FIFO ticket pattern from finalize lock) instead of failing immediately. Default behavior unchanged (fail loudly).

**Context:** Research: .tmp/research/next-tooling-areas.md §3.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

git issue: c789da2
**Resolved:** 2026-12-03T08:08:50.099Z Implemented in commit 5b37eac: intercom claim --wait bounded jitter retry on O_EXCL conflict, default fail-loud; src/intercom/claim-retry.test.ts; 94 targeted tests pass.
