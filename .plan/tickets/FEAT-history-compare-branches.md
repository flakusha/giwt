<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history compare branches

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Epic:** epic-history-search.md
**Tags:** history, compare
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt compare <ref-a> <ref-b>` showing commit-set diff (added/removed commits by patch-id) between two refs. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [x] Implementation complete — commit sets grouped by stable patch-id in `src/history/compare.ts`, exposed as `giwt compare` and `giwt history compare`
- [x] Tests assert patch-id-based added/removed sets — `src/history/compare.test.ts`, `src/commands/history.test.ts`
- [x] Documentation updated — `src/cli-usage.ts` compare help

## Verification Notes (2026-12-03)

- Implementation landed in `aad35d6` (`feat(history): patch-id search and compare`). `src/history/compare.ts` walks each ref with `git log --no-merges --max-count=2000`, groups commits by `batchPatchIds`, and returns the key-set difference; empty commits keep a unique `empty:<sha>` key. `src/commands/history-compare.ts` prints `only in <ref> (by patch-id):` sections, so a cherry-pick with an equal patch-id is omitted from both sides. `giwt compare <ref-a> <ref-b>` is registered as an alias in `src/cli-commands.ts` / `src/cli-usage.ts`; `giwt history compare` uses the same handler. Read-only.
- `bun test src/history/search.test.ts src/history/compare.test.ts src/commands/history.test.ts` → 57 pass / 0 fail. Asserting tests: `compareCommitSets: patch-id dedup > reports only truly one-sided commits, not a cherry-picked twin`, `compareCommitSets: patch-id dedup > the compare command renders the same patch-id diff`, and the updated `history compare` command test in `src/commands/history.test.ts` (both one-sided sets plus their shas).
- CLI examples: `giwt compare main other` and `giwt history compare main other` show `unique left` / `unique right` only; the cherry-picked `shared change` / `replayed change` twins are absent from both lists.
- `giwt plan validate --gates all` → 12/12 gates pass; the pre-commit `bun run check` for `aad35d6` was green (2759 tests, coverage 97.91% lines / 98.47% functions). Status remains Done — `.plan/tickets/index.json` is authoritative — and git issue 4f0e428 was not closed again.

git issue: 4f0e428

**Resolved:** 2026-12-03 registry-driven close: git issue 4f0e428 (registry tip: 7b8a2ac Konstantin Fedotov Auto-closed: appended .md marker marks FEAT-HISTORY-COMPARE-BRANCHES done)
