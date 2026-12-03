<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: intercom watch push awareness

**Status:** Done
**Priority:** medium
**Effort:** Small
**Epic:** epic-intercom-next.md
**Tags:** intercom, agents
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt intercom watch` that tails the project store's events.jsonl and prints new claims/dones in real time (file-watcher based, no polling). Reuse src/intercom/store.ts.

**Context:** Research: .tmp/research/next-tooling-areas.md §3.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

git issue: a14706d
**Resolved:** 2026-12-03T08:08:50.178Z Implemented in commit 5b37eac: intercom watch streams claim/done events via fs.watch with resumable byte offset; src/intercom/watch.test.ts; 94 targeted tests pass.
