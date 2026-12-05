<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: foreign ticket registry backend seam design

**Status:** Done
**Priority:** low
**Effort:** Medium
**Epic:** epic-linear-integrations.md
**Tags:** feat, seam, tickets, linear
**Related:** TASK-spike-one-way-linear-link-and-status-push.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Design a create/link/update/comment/status seam for foreign registries (git issues today, Linear later) with an explicit giwt→Linear mapping table; git issues stay the canonical default.

**Context:**

Dossier §4.2 lists the new adapter work: an operation seam plus a mapping of giwt type→team, status→workflow state, epic→project/milestone, parent ticket→sub-issue and extid→issue URL. The existing `VcsBackend` seam (`src/vcs/`) is the in-repo precedent, including its refuse-loudly setting policy. Because `knip` is a dead-code gate, a seam without an adopted read path is not shippable.

**Acceptance Criteria:**

- [x] Design note lists the operations and the full giwt→Linear mapping table above, including which operations are read-only
- [x] Git issues remain the default backend with unchanged behavior; an unknown backend refuses loudly with no silent fallback
- [x] Design names the first read-only adoption path so the seam is not dead code under the `knip` gate
- [x] Design only: no adapter implementation, no tokens, no network calls in `plan validate`/doctor

## Related

git issue: e381404

- `.tmp/research/linear-and-agentic-task-management.md` §4.2, §4.3
- `src/vcs/types.ts` (existing backend seam precedent)

## Design note (2026-12-05)

Source: `.tmp/research/linear-and-agentic-task-management.md` §4.2 (`:104-113`), §4.3 (`:114-122`), §5 (`:123-145`); precedent `src/vcs/types.ts` (`VcsBackend` seam + refuse-loudly setting policy).

Operations (`git issues` = current default; `Linear` = later adapter; only read paths ship now):

| Operation | git issues (default) | Linear later | Mode |
| --- | --- | --- | --- |
| list/link report | `giwt sync` local report | `issue(id:)` query | read-only |
| create | `git issue` create | `issueCreate` | write, gated |
| status update | issue close/reopen | `issueUpdate` | write, gated |
| comment | issue comment | `commentCreate` | write, deferred |
| link provenance | `git_issue` field | `linearId` field | read-only |

Full mapping:

| giwt | Linear | Rule |
| --- | --- | --- |
| type | team | configured `teamId` per project; no inference |
| status | workflow state | configured id map: Not Started→Backlog, In Progress→Started, Done→Done |
| epic | project/milestone | configured `projectId`/milestone id; never auto-create |
| parent ticket | sub-issue | explicit `parentId` mapping only |
| extid | issue URL | extid in title/description; `url` returned by lookup; `linearId` stays local provenance |

Git issues remain canonical: every existing call keeps its behavior; an unknown backend value refuses loudly with the configured name, like the VCS setting policy — no silent fallback to git issues. `.plan/*.md` stays the source of truth; no Linear projection becomes authoritative.

First read-only adoption path (keeps the seam live under `knip`): add `giwt sync --linear-report`, a local Link report that reads `**Linear-Id:**` headers plus `IndexEntry.linearId` through the seam `listLinks`/`renderLinkReport` operations and prints the same provenance lines as `src/tickets/sync-linear.ts:24-42`. No network, no credentials, no new dependency; the write operations remain unimplemented design.

## Verification (2026-12-05)

- Design note recorded above in this git-persisted ticket; git issue e381404 is the committed binding.
- Evidence: dossier `:104-122`, `:123-145`; precedent `src/vcs/types.ts`; no adapter code, token or network call added by this closure.
