<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document batch conversion

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-document-tooling.md
**Tags:** document, conversion
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add directory mode to `giwt document convert` so a whole tree converts in one pass. Reuse src/document/*. Output path mirrors input tree. (No `--glob` flag; directory recursion covers the research requirement.)

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

## Verification Notes (2026-12-03)

- `src/commands/document.ts:99-112` walks a directory, filters files by source format and mirrors the tree into `<dir>-converted`; usage at `:36-37` documents `<file|dir|->`, and `src/cli-usage.ts:38-45` lists convert.
- Verification: `bun test src/document/document.test.ts` passed 14/14 for the conversion core; no dedicated CLI test file covers the directory walk.

git issue: 0422e40
