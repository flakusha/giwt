<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: foreign ticket registry backend seam design

**Status:** Not Started
**Priority:** low
**Effort:** Medium
**Epic:** epic-foreign-task-registries.md
**Tags:** feat, seam, tickets, linear
**Related:** TASK-spike-one-way-linear-link-and-status-push.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Design a create/link/update/comment/status seam for foreign registries (git issues today, Linear later) with an explicit giwt→Linear mapping table; git issues stay the canonical default.

**Context:**

Dossier §4.2 lists the new adapter work: an operation seam plus a mapping of giwt type→team, status→workflow state, epic→project/milestone, parent ticket→sub-issue and extid→issue URL. The existing `VcsBackend` seam (`src/vcs/`) is the in-repo precedent, including its refuse-loudly setting policy. Because `knip` is a dead-code gate, a seam without an adopted read path is not shippable.

**Acceptance Criteria:**

- [ ] Design note lists the operations and the full giwt→Linear mapping table above, including which operations are read-only
- [ ] Git issues remain the default backend with unchanged behavior; an unknown backend refuses loudly with no silent fallback
- [ ] Design names the first read-only adoption path so the seam is not dead code under the `knip` gate
- [ ] Design only: no adapter implementation, no tokens, no network calls in `plan validate`/doctor

## Related

git issue: e381404

- `.tmp/research/linear-and-agentic-task-management.md` §4.2, §4.3
- `src/vcs/types.ts` (existing backend seam precedent)
