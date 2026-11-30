<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document batch conversion

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Tags:** document, conversion
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `--glob`/directory mode to `giwt document convert` so a whole tree converts in one pass. Reuse src/document/*. Output path mirrors input tree.

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 0422e40
