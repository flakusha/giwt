<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history search commits

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Epic:** epic-history-search.md
**Tags:** history, search, audit
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt history search <query>` combining patch-id exact match, rename-insensitive fingerprint (src/audit/fingerprint.ts), and subject fuzzy match. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [x] Implementation complete — patch-id exact match, rename-insensitive fingerprint twins, and fuzzy subject in `src/history/search.ts`
- [x] Tests assert the patch-id/fingerprint paths — `src/history/search.test.ts`, `src/commands/history.test.ts`
- [x] Documentation updated — `src/cli-usage.ts` history/search help

## Verification Notes (2026-12-03)

- Implementation landed in `aad35d6` (`feat(history): patch-id search and compare`). `src/history/search.ts` walks `git log --all --no-merges --max-count=2000`, reuses `batchPatchIds` for exact/abbreviated patch-id hits, calls `findAppliedDuplicates` (`src/audit/fingerprint.ts`) for rename-insensitive twins of a commit-ish query, and applies case-insensitive substring/word-/char-subsequence fuzzy subject matching. `src/commands/history-search.ts` prints `sha<TAB>subject[TAB]kind` (kind omitted for subject hits); all git access is read-only and bounded.
- `bun test src/history/search.test.ts src/history/compare.test.ts src/commands/history.test.ts` → 57 pass / 0 fail. Asserting tests: `searchHistory: stable patch-id path > a patch-id query finds both the source and its cherry-picked twin`, `searchHistory: stable patch-id path > a commit query finds its patch-id twin even with a different subject`, `searchHistory: rename-insensitive fingerprint path > a drifted re-add is found by fingerprint although patch-ids differ` (the fixture asserts the two patch-ids differ), `searchHistory: fuzzy subject path > a mistyped subject query matches without inventing patch-id hits`, and the updated `history search` / `history compare` command tests in `src/commands/history.test.ts`.
- CLI examples: `giwt history search <patch-id>` lists both cherry-picked commits tagged `patch-id`; `giwt history search <commit-sha>` finds the patch-id twin and fingerprint twin; `giwt history search idempotncy` returns a `subject` hit.
- `giwt plan validate --gates all` → 12/12 gates pass; the pre-commit `bun run check` for `aad35d6` was green (2759 tests, coverage 97.91% lines / 98.47% functions). Status remains Done — `.plan/tickets/index.json` is authoritative — and git issue 246d8ec was not closed again.

git issue: 246d8ec

**Resolved:** 2026-12-03 registry-driven close: git issue 246d8ec (registry tip: 2d4ccdd Konstantin Fedotov Auto-closed: appended .md marker marks FEAT-HISTORY-SEARCH-COMMITS done)
