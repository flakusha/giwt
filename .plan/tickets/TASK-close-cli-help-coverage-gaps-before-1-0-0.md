<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: close CLI help coverage gaps before 1.0.0

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Epic:** epic-1-0-release-readiness.md
**Tags:** help, cli
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Fill the empty USAGE entries and missing subcommand lines so giwt help covers the shipped command surface at 1.0.0.

**Context:** src/cli-usage.ts:20 branches, :23 cleanup, :52 gpg-unlock, and :77 prs are empty strings; the plan help body at :76 lists no matrix subcommand though giwt plan matrix exists (package.json:26, src/commands/plan.ts); the deps synopsis at :37-38 omits audit although the body documents it. Every other registry key has a USAGE entry, so this is a narrow documentation fix, not a new command family.

**Acceptance Criteria:**

- [x] Each previously empty USAGE entry documents syntax, flags, and read-only or mutating posture
- [x] plan matrix and deps audit appear in their synopses with flags matching the handlers
- [x] No command handler changes; bun run giwt help `<cmd>` smoke-covered for the touched entries
- [x] Help text stays consistent with src/cli-registry.ts and the AGENTS.md:12 requirement to update USAGE when commands or flags change

## Verification (2026-12-05)

Shipped in `b11e80c` (src/cli-usage.ts only): branches, cleanup, gpg-unlock, and prs now state syntax and read-only/mutating posture; `plan matrix` and `deps audit` appear in their synopses with handler-matching flags. `bun run giwt help <cmd>` exited 0 for all six touched entries; USAGE keys match all 54 commands in the registry (AGENTS.md:12). No handler changed.
