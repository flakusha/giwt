<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history compare branches

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Tags:** history, compare
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt compare <ref-a> <ref-b>` showing commit-set diff (added/removed commits by patch-id) between two refs. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [ ] Implementation complete — plain ref log; no patch-id commit-set dedup
- [ ] Tests assert patch-id-based added/removed sets
- [ ] Documentation updated

## Verification Notes (2026-12-03)

- Status changed Done → In Progress with evidence: `src/commands/history-compare.ts:12-19` prints `git log b..a` and `a..b` verbatim, without the patch-id comparison promised in the Summary.
- `bun test src/commands/history.test.ts` passed 46/46, but `src/commands/history.test.ts:1087-1094` only checks the command does not throw.
- `giwt sync --fix --import --diff-base master` rewrote Status Done and appended a registry-driven Resolved marker (index is authoritative for done-ness); both were reverted here. Git issue state was not changed.

git issue: 4f0e428

**Resolved:** 2026-12-03 registry-driven close: git issue 4f0e428 (registry tip: 7b8a2ac Konstantin Fedotov Auto-closed: appended .md marker marks FEAT-HISTORY-COMPARE-BRANCHES done)
