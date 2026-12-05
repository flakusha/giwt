<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# TASK: spike one-way Linear link and status push

**Status:** Not Started
**Priority:** low
**Effort:** Medium
**Epic:** epic-foreign-task-registries.md
**Tags:** task, linear, research, sync
**Related:** FEAT-linearid-provenance-in-ticket-index-and-sync-report.md, TASK-linear-token-storage-and-scope-threat-model.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Decide whether a dry-run-by-default `giwt sync --linear-link` can match tickets by existing extid and push status one way with a minimal GraphQL mutation set — no SDK, no two-way sync.

**Context:**

Dossier §2.1 verified that a personal API key uses `Authorization: <KEY>` while OAuth uses `Bearer <TOKEN>`; §2.2 covers `issueCreate`/`issueUpdate` (UUID or `LIN-123`); §2.3 records 429/`Retry-After` and an unversioned GraphQL schema; §5 recommends `fetch` + a pinned field set and read-only default. `parseTicketExtid`/`TICKET_EXTID_PREFIXES` live in `src/tickets/sync-registry.ts`.

**Acceptance Criteria:**

- [ ] Design note names the exact mutation set, the two auth-header shapes, team-mapping premise and 429/`Retry-After` handling
- [ ] Matching reuses `parseTicketExtid`/`TICKET_EXTID_PREFIXES`; the returned issue id maps to `linearId` from `FEAT-linearid-provenance-in-ticket-index-and-sync-report.md`
- [ ] Reads default to dry-run; any write needs an explicit flag and a documented confirmation path; two-way sync, webhooks and agent sessions stay out
- [ ] Spike output is a decision note in `.tmp/research/` or this ticket only: no production code, no new dependency, no network call in `plan validate`/doctor

## Related

git issue: c5e22b4

- `.tmp/research/linear-and-agentic-task-management.md` §2, §4.1, §5
- `FEAT-linearid-provenance-in-ticket-index-and-sync-report.md` (stores the returned id)
