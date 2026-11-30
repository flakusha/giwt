<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps audit

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Tags:** deps, security
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps audit` delegating to the PM's audit tool (bun/npm audit, uv pip-audit, cargo audit). Warns if tool missing; never fails the gate on missing tool.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: ae344a1
