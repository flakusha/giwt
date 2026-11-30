<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history compare branches

**Status:** Not Started
**Priority:** medium
**Effort:** Medium
**Tags:** history, compare
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt compare <ref-a> <ref-b>` showing commit-set diff (added/removed commits by patch-id) between two refs. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 4f0e428
