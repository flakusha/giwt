<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: plan tooling (tickets, sync, validation)

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** plan, tickets, sync, validation
**Overview:** Keep .plan/ metadata, sync, and validation deterministic and self-consistent

## Overview

Ticket parsing and templates, index projection, status/naming/caveats gates, check-links, feature matrix, and plan subcommands.

## Linked Tasks

- [x] BUG-decorated-status-lines-are-detected-but-never-rewritten-by-s.md — decorated Status lines are detected but never rewritten by sync fixers
- [x] BUG-finalize-branchtopath-is-lossy.md — finalize branchToPath is lossy — feature/foo and feature-foo map to same directory
- [x] BUG-finalize-leaves-dev-worktree-stale-after-merging.md — finalize leaves dev worktree stale after merging
- [x] BUG-finalize-step-5-5-rebuilds-code-map-from-2-sources-stripping.md — finalize Step 5.5 rebuilds code-map from 2 sources, stripping docs/spec and docs/frontend entries
- [x] BUG-giwt-ticket-drops-flags-that-follow-the-positional-body.md — giwt ticket drops flags that follow the positional body
- [ ] BUG-giwt-ticket-extid-double-prefix-resolved.md — giwt-ticket-extid-double-prefix-resolved
- [x] BUG-giwt-ticket-generates-a-status-the-status-vocab-gate-then-re.md — giwt ticket generates a Status the status-vocab gate then rejects
- [x] BUG-issues-all-still-hides-closed-issues-and-has-no-machine-form.md — issues --all still hides closed issues and has no machine formats
- [x] BUG-issues-format-full-discards-listing-on-nonzero-exit.md — issues --format full discards listing on nonzero exit
- [ ] BUG-linked-worktree-sync-defers-canonical-index-write-but-sync-a.md — linked-worktree sync defers canonical index write but sync and plan validate treat stale index as actionable
- [x] BUG-list-emoji-fabricates-sync-state-when-ahead-behind-are-unkno.md — list --emoji fabricates sync state when ahead/behind are unknown
- [x] BUG-missing-git-issue-subcommand-is-reported-as-a-corrupt-regist.md — missing git-issue subcommand is reported as a corrupt registry
- [x] BUG-normalizestatus-leaves-not-started-entries-in-other-bucket-u.md — normalizeStatus leaves 'Not Started' entries in 'other' bucket, undercounting open workstack
- [ ] BUG-parseticketfile-vs-omp-roster-divergence-on-dual-status-tick.md — parseTicketFile vs omp-roster: divergence on dual-status tickets
- [ ] BUG-rebase-lacks-already-contained-guard-compounding-an-empty-di.md — rebase lacks already-contained guard, compounding an empty-diff rewrite loop
- [x] BUG-resolvediffbase-returns-merge-base-instead-of-the-requested-.md — resolveDiffBase returns merge-base instead of the requested target, silently mis-scoping diff-base gates
- [x] BUG-shell-injection-via-extid-in-auto-close-git-issue-messages.md — shell injection via extid in auto-close git issue messages
- [x] BUG-show-search-drop-issues-with-hyphenated-or-spaced-states.md — show/search drop issues with hyphenated or spaced states
- [x] BUG-status-vocab-annotation-regex-rejects-nested-parentheses.md — status-vocab annotation regex rejects nested parentheses
- [x] BUG-sync-discards-corrupt-index-and-narrow-extid-parsing.md — sync discards corrupt index and narrow extid parsing
- [x] BUG-sync-fix-leaves-feature-matrix-and-code-map-stale.md — sync --fix leaves feature-matrix and code-map stale
- [x] BUG-sync-fix-rewrites-md-status-to-git-issue-state-reverting-pla.md — sync --fix rewrites .md status to git issue state, reverting plan status-vocab normalization
- [x] BUG-sync-fix-stamps-ticket-done-without-provenance.md — sync fix stamps ticket Done without provenance
- [x] BUG-sync-fix-statusmismatches-branch-writes-raw-git-state-into-m.md — sync --fix statusMismatches branch writes raw git state into .md, bypassing the status-vocab map
- [x] BUG-sync-rewrites-unbounded-status-lines-and-appendissueref-drop.md — sync rewrites unbounded status lines and appendIssueRef drops separator
- [x] BUG-tag-parser-keeps-bracket-quote-backtick-adornments-producing.md — tag parser keeps bracket-quote-backtick adornments producing ghost matrix rows
- [x] BUG-ticket-close-half-closes-and-lookup-prefers-commit-hash.md — ticket close half-closes and lookup prefers commit hash
- [x] BUG-ticket-create-and-sync-fix-import-emit-lint-defective-duplic.md — ticket create and sync --fix --import emit lint-defective/duplicated ticket markdown
- [x] BUG-ticket-id-inputs-accept-hash-extid-slug-everywhere.md — ticket-id-inputs-accept-hash-extid-slug-everywhere
- [x] BUG-ticket-status-parses-inside-fenced-code-blocks.md — ticket Status parses inside fenced code blocks
- [x] BUG-ticket-template-emits-empty-context-acceptance-placeholders-.md — ticket template emits empty Context/Acceptance placeholders alongside user-supplied body fields
- [ ] FEAT-bound-doctor-check-subprocesses-with-a-configurable-timeout.md — bound doctor check subprocesses with a configurable timeout
- [x] FEAT-copy-ticket-files-between-worktrees.md — copy ticket files between worktrees
- [ ] FEAT-feature-matrix-generation-from-ticket-index.md — feature matrix generation from ticket index
- [x] FEAT-finalize-gates-plan-integration.md — finalize gates plan integration
- [x] FEAT-giwt-code-map-scan-path-support-for-packages-monorepo.md — giwt code-map: scan-path support for packages/ (monorepo)
- [x] FEAT-giwt-feature-matrix-project-dimension-upstream-seam.md — giwt feature-matrix: project dimension (upstream seam)
- [x] FEAT-giwt-indexentry-project-add-project-field-and-project-header.md — giwt IndexEntry.project: add project field and Project header read (upstream seam)
- [x] FEAT-giwt-interconnect-derive-producers-consumers-siblings-from-f.md — giwt interconnect: derive producers/consumers/siblings from feature matrices
- [x] FEAT-giwt-interconnect-interconnectnodekind-artifact-generates-ed.md — giwt interconnect: InterconnectNodeKind artifact + generates edge (upstream seam)
- [x] FEAT-merge-in-staging-worktree-with-ref-move.md — merge in staging worktree with ref move
- [x] FEAT-plan-check-links-fix-to-auto-repair-stale-markdown-links-and.md — plan check-links --fix to auto-repair stale markdown links and TASK refs
- [x] FEAT-plan-links-derive-and-validate-producers-consumers-siblings.md — plan links derive and validate producers consumers siblings
- [x] FEAT-plan-metadata-subcommand-promote-frontmatter-wins-projection.md — plan metadata subcommand - promote frontmatter-wins projection from loop-lore
- [x] FEAT-plan-normalize-statuses-subcommand-to-normalize-plan-status-.md — plan normalize-statuses subcommand to normalize plan status values onto the closed vocabularies
- [x] FEAT-plan-report-subcommand-promote-loop-lore-report-plan-metadat.md — plan report subcommand - promote loop-lore report-plan-metadata into src/plan
- [x] FEAT-plan-status-per-ticket-status-plus-checkbox-rollup.md — plan status per-ticket Status plus checkbox rollup
- [x] FEAT-plan-status-subcommand.md — plan status subcommand
- [x] FEAT-plan-validate-tickets-gate-reuses-orphan-tag-and-orphan-bind.md — plan validate tickets gate reuses orphan-tag and orphan-binding detection
- [x] FEAT-public-api-exports-for-plan-modules.md — public API exports for plan modules
- [x] FEAT-reject-manual-edits-to-plan-tickets-index-json-with-a-frontm.md — reject manual edits to plan tickets index.json with a frontmatter-is-source-of-truth error
- [x] FEAT-scoped-worktree-creation-new-scope-and-tickets-flags.md — scoped worktree creation: new --scope and --tickets flags
- [x] FEAT-ship-a-consumer-runnable-conformance-suite-giwt-selftest-for.md — Ship a consumer-runnable conformance suite (giwt selftest) for repos that delete their local fork
- [x] FEAT-show-unmerged-three-way-content-of-a-ticket-file.md — show unmerged three-way content of a ticket file
- [x] FEAT-support-sharded-ticket-index-for-sync-and-plan-gates.md — support sharded ticket index for sync and plan gates
- [x] FEAT-sync-re-reads-tags-epic-related-for-entries-already-in-the-i.md — sync re-reads tags epic related for entries already in the index on every sync
- [x] FEAT-ticket-close-writes-md-status-plus-issue-state.md — ticket close writes md status plus issue state
- [x] FEAT-ticket-header-conflict-resolver-in-rebase-loop.md — ticket-header conflict resolver in rebase loop
- [x] FEAT-ticket-template-requires-possible-caveats-and-issues-to-avoi.md — ticket template requires possible caveats and issues to avoid
- [x] FEAT-universal-post-merge-plan-reconciliation.md — universal post-merge plan reconciliation
- [x] FEAT-weave-damage-scan-duplicated-and-orphaned-blocks-are-structu.md — weave damage scan: duplicated and orphaned blocks are structurally silent
- [x] FIX-errors-test-ts-leaks-process-env-repo-root-into-later-test-f.md — errors.test.ts leaks process.env.REPO_ROOT into later test files, breaking loadConfig tests
- [x] FIX-plan-validate-path-doubling-in-worktrees-and-unbounded-outpu.md — plan validate: path doubling in worktrees and unbounded output
- [x] FIX-sync-fix-reports-one-refusal-for-every-registry-failure-clas.md — sync --fix reports one refusal for every registry failure class
- [x] FIX-sync-parse-first-bold-colon-match-mis-parses-when-body-prose.md — sync-parse first-bold-colon match mis-parses when body prose re-spells a field or metadata drifts past line 30
- [x] FIX-wire-plandir-setting-into-plan-command.md — wire planDir setting into plan command
- [x] TASK-METADATA-PROBE.md — metadata probe
- [x] TASK-WORKTREE-TICKET-CREATION-WORKS.md — worktree ticket creation works
- [x] TASK-backlog-dir-requirement-should-be-optional-given-ticket-epic.md — backlog dir requirement should be optional given ticket/epic auto-discovery
- [x] TASK-backlog.md — backlog
- [x] TASK-caveats-coverage-metric-for-the-ticket-corpus.md — caveats coverage metric for the ticket corpus
- [x] TASK-commit-wt-on-protected-branch-direct-commit-scenario.md — commit-wt on-protected-branch direct commit scenario
- [x] TASK-detect-title-drift-between-ticket-filename-slug-and-h1.md — detect title drift between ticket filename slug and H1
- [x] TASK-giwt-plan-validate-status-vocab-gate.md — Add `giwt plan validate --status-vocab` gate (closed enum + fix)
- [x] TASK-giwt-sync-recalculate-tickets-index-inside-a-worktree.md — giwt sync: recalculate tickets index inside a worktree
- [x] TASK-giwt-ticket-create-tickets-from-inside-a-worktree.md — giwt ticket: create tickets from inside a worktree
- [x] TASK-migrate-plan-backlog-sync-to-a-top-level-backlog-command.md — migrate plan backlog-sync to a top-level backlog command
- [x] TASK-normalize-epic-field-spelling-variants-in-linkage.md — normalize Epic field spelling variants in linkage
- [x] TASK-plan-validate-reject-case-insensitive-ticket-filename-collis.md — plan validate: reject case-insensitive ticket filename collisions
- [x] TASK-plan-validate-resolve-7-residual-gate-errors-after-the-featu.md — plan validate: resolve 7 residual gate errors after the feature wave
- [x] TASK-plan-validate-scope-ticket-format-link-gates-to-the-diff-bas.md — plan validate: scope ticket-format/link gates to the diff base
- [x] TASK-plan-validate-warn-on-unknown-ticket-headers.md — plan validate: warn on unknown ticket headers
- [x] TASK-search-output-shows-related-ticket-file.md — search output shows related ticket file
- [x] TASK-shard-tickets-index-or-stop-per-branch-index-commits.md — shard tickets index or stop per-branch index commits
- [x] TASK-show-state-resolve-plan-tickets-filename-slugs.md — show/state resolve plan tickets filename slugs
- [x] TASK-ticket-index-sync-spends-3074-subprocess-spawns-on-a-single-.md — ticket index sync spends 3074 subprocess spawns on a single batched git cat-file --batch-check
- [x] TASK-ticket-index-tags-end-to-end-unbound-to-epic-advisory-notice.md — Ticket index: tags end-to-end + unbound-to-epic advisory notice
- [x] TASK-verify-feat-chat-finishers-ticket-claims-before-merge.md — verify feat chat finishers ticket claims before merge

git issue: e20e580
