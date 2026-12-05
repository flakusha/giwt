<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: define 1.0.0 release scope and changelog

**Status:** Not Started
**Priority:** high
**Effort:** Medium
**Epic:** epic-1-0-release-readiness.md
**Tags:** release, docs
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Decide and record what 1.0.0 means for giwt. There is no in-repo target: package.json:4 is 0.1.0, no README.md or CHANGELOG.md exists, and the only 1.0.0 references are loop-lore prerequisites (.plan/tickets/FEAT-support-sharded-ticket-index-for-sync-and-plan-gates.md:19) and the pijul beta floor. This definition is an [INFERENCE], not a fact.

**Context:** Research docs .tmp/research/next-tooling-areas.md and package-managers.md contain no 1.0.0 target; every research-derived child epic and ticket is Done. src/cli.ts:121 already exposes pkg.version. The release contract must be written down before a version tag exists.

**Acceptance Criteria:**

- [ ] In-repo decision recording the 1.0.0 scope, exit criteria, and explicit exclusions (A2A adapter, PDF/DOCX ingestion, dependency-graph queries stay skipped)
- [ ] package.json version moved to 1.0.0 with a changelog covering the shipped research rounds
- [ ] Root README with install, CLI entry points, and a link to the stability statement
- [ ] The cross-repo 1.0.0 reference in FEAT-support-sharded-ticket-index-for-sync-and-plan-gates.md:19 reconciled so it cannot be mistaken for a giwt target
- [ ] No new feature surface; no src/ changes required by this ticket
