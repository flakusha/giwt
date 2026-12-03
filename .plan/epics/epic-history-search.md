<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: history search (semantic commit search, cross-branch compare)

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** history, search, audit
**Overview:** Promote audit-only fingerprinting to interactive search and add cross-branch commit-set comparison

## Overview

`src/history/` and `src/audit/` provide patch-id audit, skip ledger, and
rename-insensitive fingerprinting, but only as audit gates. This epic promotes
them to interactive search and adds cross-branch comparison.

## Linked Tasks

- [x] FEAT-history-search-commits.md — medium: `giwt history search <query>` (patch-id + fingerprint + subject)
- [x] FEAT-history-compare-branches.md — medium: `giwt compare <ref-a> <ref-b>` commit-set diff

git issue: (to be filed)

git issue: f581220

## Verification Notes (2026-12-03)

- Both children are Done in the authoritative `.plan/tickets/index.json`; their registry-driven follow-up closures landed in `ad0dc46` and the index sync in `0093838`.
- `5b37eac` adds the opt-in cross-repo fingerprint ledger (`src/history/ledger.ts`, `src/commands/history-dedupe.ts`) with tests in `src/commands/history.test.ts` (+101 lines) and `src/history/ledger.test.ts` (+104 lines); `bun test src/commands/history.test.ts` previously passed 46/46.
**Resolved:** 2026-12-03T08:24:58.606Z Epic closed 2026-12-03: all linked children Done in .plan/tickets/index.json; implementation 5b37eac, ticket closures ad0dc46, index sync 0093838.
