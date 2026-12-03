<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: giwt IndexEntry.project: add project field and Project header read (upstream seam)

**Status:** Done
**Priority:** low
**Effort:** Medium
**Epic:** epic-plan-tooling.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Upstream feature request from loop-lore project-metadata spec §10.4(i). Add IndexEntry.project field plus a **Project:** header read in sync-parse/index-projection/metadata-fields so plan artifacts can be attributed to a project. Currently giwt has no reader for Project (metadata-fields.ts only matches Tags|Labels|Epic). Source: loop-lore ProjectMetadata-SPEC-DRAFT §10.4.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated (IndexEntry doc comment)
**Resolved:** 2026-11-01T05:07:05.043Z
