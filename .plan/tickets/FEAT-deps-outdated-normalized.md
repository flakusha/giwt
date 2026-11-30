<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps outdated normalized

**Status:** Not Started
**Priority:** medium
**Effort:** Medium
**Tags:** deps, bun, uv, cargo
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps outdated [--pm bun|uv|cargo|auto] [--json]` that runs the PM's outdated check and normalizes to `{name, current, wanted, latest, severity}`. Read-only, no installs.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: beab9e6
