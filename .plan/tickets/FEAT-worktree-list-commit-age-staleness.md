<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: worktree list commit-age staleness

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-finalize-worktree-lifecycle.md
**Tags:** worktrees, list, staleness
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Extend the existing `giwt list --json` worktree dashboard with last-commit age so agents can pick fresh targets; no new command alias.

**Context:** Research: .tmp/research/next-tooling-areas.md §4 (`giwt worktrees --json` with staleness by last commit age). `src/commands/list.ts:18-47` already emits branch/path/head/ahead/behind and missing-dir/ref staleness; a 2026-12-03 `giwt list --json` run had no age field.

**Acceptance Criteria:**

- [x] `giwt list --json|--toml|--emoji` includes `last_commit_at` (ISO) and `age_days` per worktree from the branch HEAD commit; missing refs yield null/omitted fields, never fabricated zeros.
- [x] `--stale-after <n><s|m|h|d>` marks or filters worktrees whose last commit exceeds the budget; default off and human output unchanged unless the flag is given.
- [x] One deterministic test in `src/commands/list.test.ts` covers fresh, stale and missing-ref rows.

git issue: 9a98326
**Resolved:** 2026-12-03T08:08:50.255Z Implemented in commit 5b37eac: list --json/--toml/--emoji last_commit_at+age_days, --stale-after, nulls for missing refs; src/commands/list.test.ts; 94 targeted tests pass.
