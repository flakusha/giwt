<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: history search (semantic commit search, cross-branch compare)

**Status:** Not Started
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

- [ ] FEAT-history-search-commits.md — medium: `giwt history search <query>` (patch-id + fingerprint + subject)
- [ ] FEAT-history-compare-branches.md — medium: `giwt compare <ref-a> <ref-b>` commit-set diff

git issue: (to be filed)

git issue: f581220
