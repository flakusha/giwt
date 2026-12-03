<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: plan validate: warn on unknown ticket headers

**Status:** Done
**Priority:** Medium
**Effort:** Small
**Epic:** epic-plan-tooling.md
**Tags:** validate
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Warn-level finding listing **X:** headers outside the known vocabulary. Unknown headers must NOT fail the gate (warn-only). No allow-list file; hardcode the set next to the gate with a comment. Mirror: loop-lore TASK-plan-validate-warn-on-unknown-ticket-headers (issue d67ebb8). **Context:** G10 in .tmp/research/giwt-md-json-roundtrip-gaps-2026-11-26.md. **Acceptance Criteria:** unknown headers reported as warn findings; known variants pass; fenced code blocks ignored.
