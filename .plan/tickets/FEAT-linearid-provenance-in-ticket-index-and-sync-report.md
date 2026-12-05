<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: linearId provenance in ticket index and sync report

**Status:** Done
**Priority:** low
**Effort:** Medium
**Epic:** epic-linear-integrations.md
**Tags:** feat, linear, sync, provenance
**Related:** TASK-spike-one-way-linear-link-and-status-push.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Add an optional `linearId` to `IndexEntry` and surface it in the `giwt sync` report so a future Linear link can be recorded locally without changing the markdown/git-issue substrate or calling the network.

**Context:**

`IndexEntry` (`src/tickets/sync-ticket-types.ts:33-49`) carries `hash`, `extid`, `git_issue`, `status` and other local metadata but no foreign-registry field; the report (`src/tickets/sync-report.ts`) prints only local mismatch classes. Dossier §4.1/§4.2 proposes reusing the provenance-stamp pattern already used for git-issue hashes. Source: `.tmp/research/linear-and-agentic-task-management.md` (2026-12-05).

**Acceptance Criteria:**

- [x] `IndexEntry` gains optional `linearId`; sync provenance read/write round-trips it without changing existing `hash`/`git_issue` behavior
- [x] Both index layouts (legacy `index.json` and sharded) preserve the field; entries without it are byte-identical
- [x] `giwt sync` report shows the linked-ticket count from local index data only — no fetch, no credential read, no new dependency
- [x] Tests cover present/absent `linearId` read, write and report; `bun run check` and plan gates stay green

Scope boundary — no Linear API call, status push or two-way sync; those belong to separate tickets.

git issue: 915f7ab

## Related

- `.tmp/research/linear-and-agentic-task-management.md` §4.1, §4.2, §5
- `TASK-spike-one-way-linear-link-and-status-push.md` (consumer of the field)

## Verification (2026-12-05)

- Landed in commit `7241e17`: `src/tickets/sync-parse.ts:84` parses `**Linear-Id:**`; `src/tickets/sync-ticket-types.ts:45-46` adds optional `IndexEntry.linearId`.
- `src/tickets/sync-linear.ts:24-42` collects/renders local links, `:45-58` drift gate, `:60-77` index refresh; `src/tickets/sync-index.ts:175-176,300,318` feeds both index layouts and JSON output; `src/tickets/sync-report.ts:200` renders the provenance line.
- Tests: `src/tickets/sync-parse.test.ts:71-72`, `src/tickets/sync-index-run.test.ts:1520-1551`, `src/commands/sync.test.ts:167-191`; plus `src/tickets/sync-fix-regressions.test.ts:52`, `src/tickets/sync-ticket-index.test.ts:270`.
- `bun run check` green on `7241e17`: 2766 pass / 0 fail. No network call or credential read in the report path.
