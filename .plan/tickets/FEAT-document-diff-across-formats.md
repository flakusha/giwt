<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: document diff across formats

**Status:** Done
**Priority:** medium
**Effort:** Small
**Epic:** epic-document-tooling.md
**Tags:** document, diff
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt document diff <a> <b> [--format]` that normalizes both inputs to a canonical markdown form (reusing src/document/*) then diffs. Read-only. Output: unified diff or `--json`.

**Context:** Research: .tmp/research/next-tooling-areas.md §1.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

## Verification Notes (2026-12-03)

- `src/commands/document.ts:39,254-273` normalizes both inputs via `canonical` and emits unified diff or JSON; helpers live in `src/commands/document-helpers.ts:56-83`. Help text: `src/cli-usage.ts:38-45`.
- Verification: `bun run src/cli.ts document diff .plan/tickets/FEAT-document-diff-across-formats.md .plan/tickets/FEAT-document-batch-conversion.md --format md --json` produced `{a,b,format,identical,diff}`; `bun test src/document/document.test.ts` passed 14/14 (core conversion, not the CLI diff path).

git issue: f676d78
