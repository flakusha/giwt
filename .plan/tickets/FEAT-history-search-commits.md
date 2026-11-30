<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: history search commits

**Status:** Not Started
**Priority:** medium
**Effort:** Medium
**Tags:** history, search, audit
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt history search <query>` combining patch-id exact match, rename-insensitive fingerprint (src/audit/fingerprint.ts), and subject fuzzy match. Read-only.

**Context:** Research: .tmp/research/next-tooling-areas.md §2.

**Acceptance Criteria:**

- [ ] Implementation complete
- [ ] Tests passing
- [ ] Documentation updated

git issue: 246d8ec
