<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: docs sync-agents: populate .agents/ skill files from the docs corpus

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability
**Epic:** epic-document-tooling.md

**Summary:**

No description provided.

**Context:**

(fill in before starting: why this change, constraints, alternatives considered.)

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated
**Resolved:** 2026-10-04T02:19:27.731Z Landed: docs sync-agents subcommand (idempotent skill export, frontmatter name/description/source, unmanaged preserved, outside-root refusal); smoke 112 written/unchanged rerun; tests 8 green; full gate green
