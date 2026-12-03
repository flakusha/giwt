<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document semantic search

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Epic:** epic-document-tooling.md
**Tags:** document, search
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt document search <query> <dir>` that converts inputs to markdown (src/document/*) and runs a ranked full-text search over the corpus. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

## Verification Notes (2026-12-03)

- `src/commands/document.ts:146-171` converts corpus files via `canonical` (`:56-66` in `src/commands/document-helpers.ts`) and ranks by token hit count; help text: `src/cli-usage.ts:38-45`.
- Verification: `bun run src/cli.ts document search fingerprint .plan/tickets` returned ranked `score<TAB>file` rows. Known debt: `:173-252` repeats the same search block four times; no dedicated CLI test file exists.

git issue: 55e171d
