<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: intercom conflict retry

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Tags:** intercom, agents
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** When a double-claim occurs, offer `--wait <ms>` that retries with backoff (reuse FIFO ticket pattern from finalize lock) instead of failing immediately. Default behavior unchanged (fail loudly).

**Context:** Research: .tmp/research/next-tooling-areas.md §3.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: c789da2
