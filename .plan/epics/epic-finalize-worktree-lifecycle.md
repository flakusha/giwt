<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: finalize and worktree lifecycle

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** finalize, worktree, staging, teardown
**Overview:** Make finalize, worktree merge, and teardown safe for concurrent agents

## Overview

Finalize gates and locking, staging-worktree merges, abort/stash recovery, branch/path resolution, and teardown fallbacks.

## Linked Tasks

- [x] BUG-commit-wt-hardcodes-no-verify-bypassing-the-consuming-repo-p.md — commit-wt hardcodes --no-verify, bypassing the consuming repo pre-commit hook
- [x] BUG-delete-stash-dance-after-staging-merge-lands.md — delete stash dance after staging merge lands
- [x] BUG-finalize-alreadymerged-check-is-incomplete.md — finalize alreadyMerged check is incomplete — rev-list count misses content-equivalent branches
- [x] BUG-finalize-check-failure-report-never-names-failed-gates-check.md — finalize check-failure report never names failed gates (checks[].command schema ignored)
- [x] BUG-finalize-direct-merge-allows-fast-forward.md — finalize direct merge allows fast-forward — no merge commit created
- [x] BUG-finalize-findworktree-only-checks-tree-dir.md — finalize findWorktree only checks `tree/<dirName>` — misses worktrees at custom paths
- [ ] BUG-finalize-leaks-worktree-and-branch-when-the-target-already-c.md — finalize leaks worktree and branch when the target already contains the branch
- [x] BUG-finalize-legacy-and-prune-dry-run-flags-are-swallowed-as-the.md — finalize-legacy-and-prune-dry-run-flags-are-swallowed-as-the-branch-name
- [x] BUG-finalize-step1-doesnt-check-untracked-files.md — finalize step1 doesnt check untracked files — silent data loss on worktree removal
- [x] BUG-finalize-teardown-branch-deletion-fallback-is-silent.md — finalize teardown branch deletion -d to -D fallback is silent — discards unmerged commits without warning
- [x] BUG-finalize-teardown-doesnt-verify-worktree-exists.md — finalize teardown doesnt verify worktree exists — confusing error on externally-removed worktree
- [x] BUG-finalize-teardown-worktree-removal-failure-is-non-fatal.md — finalize teardown worktree removal failure is non-fatal — leaks worktree dir and admin entry
- [x] BUG-giwt-remove-cannot-target-a-worktree-by-path-only-by-branch.md — giwt remove cannot target a worktree by path — only by branch
- [x] BUG-remove-branch-only-force-deletes-the-reflog-it-advertises-as.md — remove --branch-only --force deletes the reflog it advertises as the recovery path
- [x] BUG-remove-path-auto-detection-matches-main-worktree-registratio.md — remove path auto-detection matches main worktree registration
- [x] BUG-scoped-marker-path-is-cwd-relative-so-worktree-scope-writes-.md — scoped marker path is cwd-relative so worktree scope writes fail/misplace
- [x] FEAT-advisory-giwt-lock-status-command.md — advisory giwt lock status command
- [ ] FEAT-bounded-output-mode-for-check-and-test-streams.md — bounded output mode for check and test streams
- [x] FEAT-doctor-unclosed-resource-leak-check.md — doctor unclosed-resource leak check
- [x] FEAT-finalize-dry-run-scope-decision-true-dry-run-or-rename.md — finalize --dry-run scope decision: true dry-run or rename
- [x] FEAT-narrow-finalize-lock-to-merge-steps.md — narrow finalize lock to merge steps
- [x] FEAT-reconcile-leftover-finalize-stashes-in-a-temp-worktree.md — reconcile leftover finalize stashes in a temp worktree
- [ ] FEAT-record-per-step-durationms-in-run-events.md — record per-step durationMs in run events
- [x] FEAT-runs-failure-triage-extract-fail-blocks-and-diff-two-runs.md — runs failure triage: extract fail blocks and diff two runs
- [x] FEAT-worktree-list-commit-age-staleness.md — worktree list commit-age staleness
- [ ] FIX-add-jitter-to-the-finalize-lock-retry-backoff.md — add jitter to the finalize lock retry backoff
- [x] FIX-bun-test-from-the-repo-root-sweeps-100-worktree-test-files-c.md — bun test from the repo root sweeps 100 worktree test files, causing spurious failures
- [ ] FIX-finalize-cannot-name-the-failed-gate-report-schema-drops-the.md — finalize cannot name the failed gate: report schema drops the name field
- [x] FIX-finalize-does-not-surface-gate-results-on-failure.md — finalize does not surface gate results on failure
- [x] FIX-giwt-remove-cannot-delete-a-branch-whose-worktree-is-gone.md — giwt remove cannot delete a branch whose worktree is already gone
- [x] FIX-referenced-artifacts-must-outlive-the-console.md — referenced artifacts must outlive the console
- [x] FIX-run-records-die-with-the-worktree-and-lack-outcome-data.md — run records die with the worktree and lack outcome data
- [x] FIX-stale-worktree-registry-list-shows-removed-worktrees-and-bra.md — stale worktree registry: list shows removed worktrees and branches
- [x] INFRA-dispose-two-stale-loop-lore-worktrees.md — dispose two stale loop lore worktrees
- [x] TASK-consolidation-worktree-bootstrap-scanflags-stale-size-allow.md — consolidation: worktree bootstrap, scanFlags, stale size-allow

git issue: 6f909f7
