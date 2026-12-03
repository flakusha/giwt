<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history search commits

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Tags:** history, search, audit
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt history search <query>` combining patch-id exact match, rename-insensitive fingerprint (src/audit/fingerprint.ts), and subject fuzzy match. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [ ] Implementation complete — subject substring only; patch-id and fingerprint matching not wired
- [ ] Tests assert the patch-id/fingerprint paths
- [ ] Documentation updated

## Verification Notes (2026-12-03)

- Status changed Done → In Progress with evidence: `src/commands/history-search.ts:11-18` lowercases `git log --all --pretty=%H%x09%s` and filters subjects by substring. `commitFingerprint`/`findAppliedDuplicates` (`src/audit/fingerprint.ts:47-142`) are not called and there is no patch-id match.
- `bun test src/commands/history.test.ts` passed 46/46, but `src/commands/history.test.ts:1077-1085` only checks the command does not throw, so the ticket's acceptance is not met.
- `giwt sync --fix --import --diff-base master` rewrote Status Done and appended a registry-driven Resolved marker (index is authoritative for done-ness); both were reverted here. Git issue state was not changed.

git issue: 246d8ec

**Resolved:** 2026-12-03 registry-driven close: git issue 246d8ec (registry tip: 2d4ccdd Konstantin Fedotov Auto-closed: appended .md marker marks FEAT-HISTORY-SEARCH-COMMITS done)
