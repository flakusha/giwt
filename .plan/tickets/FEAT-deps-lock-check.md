<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps lock check

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-deps-package-managers.md
**Tags:** deps, lockfile
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps lock --check` verifying lockfile is in sync with manifest (bun: frozen-lockfile dry-run; uv: `uv lock --check`; cargo: offline build). Read-only.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

git issue: 47d11c5
**Resolved:** 2026-12-03T08:08:49.940Z Implemented in commit 5b37eac: giwt deps lock --check with read-only bun/uv/cargo checks; src/deps/lock.test.ts; 94 targeted tests pass.
