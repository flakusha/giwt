<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FIX: reconcile unticked acceptance criteria in done tickets

**Status:** Not Started
**Priority:** high
**Effort:** Medium
**Epic:** epic-1-0-release-readiness.md
**Tags:** plan, quality, release

**Summary:** Before tagging 1.0.0, make Done plan state honest: 248 of 248 tickets are Done in .plan/tickets/index.json and all 12 epics are Done, yet 68 ticket files still contain unchecked - [ ] lines and several epics still list unchecked linked tasks. Five index keys carry doubled FEAT- prefixes.

**Context:** giwt plan status --tickets counts these boxes (src/commands/plan/status.ts:53) but does not resolve them. Examples: .plan/tickets/BUG-linked-worktree-sync-defers-canonical-index-write-but-sync-a.md:6 says Done while :55-57 leave Implementation complete / Tests passing / Documentation updated unticked; .plan/tickets/BUG-finalize-alreadymerged-check-is-incomplete.md:33-35; .plan/epics/epic-finalize-worktree-lifecycle.md:25,36,41,44,46; .plan/epics/epic-plan-tooling.md:24,28,32,33,50,52. Doubled keys sit at .plan/tickets/index.json:1911,1928,1945,1962,1980.

**Acceptance Criteria:**

- [ ] Inventory all unticked boxes and classify each as a stale placeholder or genuinely unshipped work
- [ ] Stale boxes ticked or deleted with evidence; genuinely unshipped work implemented or moved to a new open ticket before release
- [ ] Doubled FEAT- prefixes normalized in the .md sources, then giwt sync --fix rebinds the index
- [ ] Done epic Linked Tasks checkboxes match their index statuses
- [ ] bun run plan:artifacts, giwt plan validate, and giwt sync report mode green; no silent mass-tick
