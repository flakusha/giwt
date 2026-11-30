<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps lock check

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Tags:** deps, lockfile
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps lock --check` verifying lockfile is in sync with manifest (bun: frozen-lockfile dry-run; uv: `uv lock --check`; cargo: offline build). Read-only.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 47d11c5
