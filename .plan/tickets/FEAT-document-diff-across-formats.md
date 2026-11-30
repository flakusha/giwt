<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document diff across formats

**Status:** Not Started
**Priority:** medium
**Effort:** Small
**Tags:** document, diff
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt document diff <a> <b> [--format]` that normalizes both inputs to a canonical markdown form (reusing src/document/*) then diffs. Read-only. Output: unified diff or `--json`.

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: f676d78
