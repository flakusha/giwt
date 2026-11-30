<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: doctor deps check

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Tags:** deps, doctor
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add a warn-only doctor check id `deps` gated by presence of the relevant manifest file (package.json, pyproject.toml, Cargo.toml). Surfaces outdated/audit findings without failing.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 73c92c2
