<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: doctor deps check

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-deps-package-managers.md
**Tags:** deps, doctor
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add a warn-only doctor check id `deps` gated by presence of the relevant manifest file (package.json, pyproject.toml, Cargo.toml). Surfaces outdated/audit findings without failing.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

git issue: 73c92c2
**Resolved:** 2026-12-03T08:08:50.021Z Implemented in commit 5b37eac: warn-only deps doctor check gated by manifest presence, wired into check ids; src/doctor/check/deps.test.ts; 94 targeted tests pass.
