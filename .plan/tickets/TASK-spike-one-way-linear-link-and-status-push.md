<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# TASK: spike one-way Linear link and status push

**Status:** Done
**Priority:** low
**Effort:** Medium
**Epic:** epic-linear-integrations.md
**Tags:** task, linear, research, sync
**Related:** FEAT-linearid-provenance-in-ticket-index-and-sync-report.md, TASK-linear-token-storage-and-scope-threat-model.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Decide whether a dry-run-by-default `giwt sync --linear-link` can match tickets by existing extid and push status one way with a minimal GraphQL mutation set — no SDK, no two-way sync.

**Context:**

Dossier §2.1 verified that a personal API key uses `Authorization: <KEY>` while OAuth uses `Bearer <TOKEN>`; §2.2 covers `issueCreate`/`issueUpdate` (UUID or `LIN-123`); §2.3 records 429/`Retry-After` and an unversioned GraphQL schema; §5 recommends `fetch` + a pinned field set and read-only default. `parseTicketExtid`/`TICKET_EXTID_PREFIXES` live in `src/tickets/sync-registry.ts`.

**Acceptance Criteria:**

- [x] Design note names the exact mutation set, the two auth-header shapes, team-mapping premise and 429/`Retry-After` handling
- [x] Matching reuses `parseTicketExtid`/`TICKET_EXTID_PREFIXES`; the returned issue id maps to `linearId` from `FEAT-linearid-provenance-in-ticket-index-and-sync-report.md`
- [x] Reads default to dry-run; any write needs an explicit flag and a documented confirmation path; two-way sync, webhooks and agent sessions stay out
- [x] Spike output is a decision note in `.tmp/research/` or this ticket only: no production code, no new dependency, no network call in `plan validate`/doctor

## Related

git issue: c5e22b4

- `.tmp/research/linear-and-agentic-task-management.md` §2, §4.1, §5
- `FEAT-linearid-provenance-in-ticket-index-and-sync-report.md` (stores the returned id)

## Decision note (2026-12-05)

Source: `.tmp/research/linear-and-agentic-task-management.md` §2.1 (`:28-46`), §2.2 (`:47-61`), §2.3 (`:62-71`), §4.1 (`:93-103`), §5 (`:123-145`), §7 URLs (`:159-162`: `https://linear.app/developers/graphql.md`, `/oauth-2-0-authentication.md`, `/rate-limiting.md`, `/deprecations.md`).

Exact minimal operation set against `https://api.linear.app/graphql`, using native `fetch`, pinned fields only:

```graphql
query LinkLookup($id: String!) {
  issue(id: $id) { id identifier url team { id } state { id name } }
}
mutation TicketLink($input: IssueCreateInput!) {
  issueCreate(input: $input) { success issue { id identifier url } }
}
mutation StatusPush($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) {
    success issue { id identifier url state { id name } }
  }
}
```

- Lookup id is the extid-derived `LIN-123` identifier (`issueUpdate` accepts UUID or shorthand); `issueCreate` lands in the configured team first Backlog state. Reuse `parseTicketExtid`/`TICKET_EXTID_PREFIXES` (`src/tickets/sync-registry.ts`); record the returned id as `**Linear-Id:**` → `IndexEntry.linearId` (no new canonical field).
- Auth header shapes, never mixed: personal key → `Authorization: <KEY>`; OAuth → `Authorization: Bearer <TOKEN>`.
- Team-mapping premise: one configured Linear team id per giwt project, no inference; workflow-state and project/milestone ids come from config, extid stays in the issue title/description for lookup.
- 429/`RATELIMITED`: honour `Retry-After` seconds, at most one bounded retry, no bursts; GraphQL is unversioned, so pin this field set and watch the changelog.
- Dry-run default: `giwt sync --linear-link` reports matches only; writes require explicit `--apply` plus confirmation. No SDK, no webhooks, no two-way sync, no agent sessions, no credential reads in gates.

Decision: implement one-way link/status push later, only after the token threat model is accepted and real demand appears. No code, dependency, network call or credential added now.

## Verification (2026-12-05)

- Decision note recorded above in this git-persisted ticket; git issue c5e22b4 is the committed binding.
- Evidence: dossier `:28-46`, `:47-61`, `:62-71`, `:93-103`, `:123-145`, `:159-162`; no production file or dependency changed by this closure.
