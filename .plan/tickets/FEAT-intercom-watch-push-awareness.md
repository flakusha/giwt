<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: intercom watch push awareness

**Status:** Not Started
**Priority:** medium
**Effort:** Small
**Tags:** intercom, agents
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt intercom watch` that tails the project store's events.jsonl and prints new claims/dones in real time (file-watcher based, no polling). Reuse src/intercom/store.ts.

**Context:** Research: .tmp/research/next-tooling-areas.md §3.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: a14706d
