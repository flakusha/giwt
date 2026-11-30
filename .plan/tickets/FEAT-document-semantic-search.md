<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document semantic search

**Status:** Not Started
**Priority:** medium
**Effort:** Medium
**Tags:** document, search
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt document search <query> <dir>` that converts inputs to markdown (src/document/*) and runs a ranked full-text search over the corpus. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 55e171d
