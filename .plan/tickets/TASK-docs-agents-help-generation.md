<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: docs, agents, help generation and updates

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-document-tooling.md
**Tags:** docs, help
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Generate and update documentation, agent guidance, and CLI help text for newly added document subcommands (diff, search, batch conversion) and other recent features.

**Context:** Documentation, agent guidance and CLI help updates folded into commit `5b37eac` alongside the next-tooling features.

**Acceptance Criteria:**

- [x] Documentation updated
- [x] Agent guidance updated
- [x] CLI help text updated

## Verification Notes (2026-12-03)

- Landed in commit `5b37eac`: `AGENTS.md` documents the cross-repo fingerprint ledger / list-age seam and the document CLI (`diff`, `search`, directory `convert`).
- `src/cli-usage.ts` and command help in `src/commands/{document,doctor,history,intercom,deps,list}.ts` cover document diff/search, `deps lock --check`, the `deps` doctor check, `intercom watch` and `claim --wait`, and `list --stale-after`.
- No git issue was bound to this pending TASK (no `git issue:` line), so no issue was closed; status was set from the landed commit and 94 targeted acceptance tests pass.

git issue: d9a07ab
