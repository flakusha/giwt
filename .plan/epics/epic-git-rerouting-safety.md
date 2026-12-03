<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: git rerouting safety

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** git, security, policy, passthrough
**Overview:** Keep git/VCS passthrough and history-rewriting paths guarded against unsafe invocations

## Overview

Git invocation policy, identity guards, rebase safety, GPG signing, and VCS backend passthrough policies (jj, pijul).

## Linked Tasks

- [x] BUG-commit-msg-hook-drift-between-giwt-and-omp-plugins.md — commit-msg hook drift between giwt and omp-plugins
- [x] BUG-exec-identity-patterns-author-equals-form-only-misses-space-.md — EXEC_IDENTITY_PATTERNS --author equals-form only misses space-form and gpgsign bypass
- [x] BUG-git-shim-measured-m-m-combined-message-as-subject-tripping-t.md — git shim measured -m/-m combined message as subject, tripping the 72-char gate
- [x] BUG-giwt-lifecycle-config-writes-invisible-to-omp-guard.md — giwt lifecycle config writes invisible to omp guard
- [x] BUG-gpg-unlock-warmup-success-is-not-verifiable-across-agents.md — gpg-unlock warmup success is not verifiable across agents
- [ ] BUG-gpg-warmup-cannot-outlive-max-cache-ttl.md — gpg warmup cannot outlive max-cache-ttl despite success report
- [x] BUG-rebase-exec-identity-guard-bypassed-by-ix-short-flag-cluster.md — rebase --exec identity guard bypassed by -ix short-flag cluster and regex gaps
- [x] BUG-rebase-exec-not-blocked-in-giwt-git-passthrough-policy.md — rebase --exec not blocked in giwt git passthrough policy
- [x] BUG-rebase-refuses-a-dirty-worktree-with-no-escape-hatch.md — rebase refuses a dirty worktree with no escape hatch
- [x] BUG-reconcile-gpg-amend-test-flakes-under-parallel-gate-load.md — reconcile gpg amend test flakes under parallel gate load
- [x] BUG-squash-commit-failure-strands-staged-changes-in-dev.md — squash commit failure strands staged changes in dev
- [x] FEAT-commit-co-author-trailer-policy-strip-llm-keep-real-aggregat.md — commit co-author trailer policy: strip LLM, keep real, aggregate in squash
- [x] FEAT-destructive-gpg-bypass-git-guard-cc-safety-net-seeded.md — destructive + gpg-bypass git guard (cc-safety-net seeded)
- [x] FEAT-export-a-reusable-cold-cache-gpg-warm-helper-so-consumers-st.md — export a reusable cold-cache GPG warm helper so consumers stop inlining gpg-unlock internals
- [x] FEAT-feat-jj-jujutsu-vcs-support.md — jj (Jujutsu) VCS support
- [x] FEAT-feat-pijul-vcs-support.md — pijul VCS support
- [x] FEAT-feat-vcs-backend-seam-and-backend-setting.md — vcs backend seam and backend setting
- [x] FEAT-git-invocation-allowlist-policy-configurable-lists.md — git invocation allowlist policy + configurable lists
- [x] FEAT-giwt-git-passthrough-command-for-harness-rerouting.md — giwt git passthrough command for harness rerouting
- [x] FEAT-jj-workspace-lifecycle-rename-pinning-and-signing-identity-m.md — jj workspace lifecycle rename pinning and signing identity mapping
- [x] FEAT-jj-workspace-signing-finalize-integration.md — jj workspace signing finalize integration
- [x] FEAT-pijul-channel-record-conflict-integration.md — pijul channel record conflict integration
- [x] FEAT-rebase-auto-resolve-superset-side-conflicts.md — rebase auto-resolve superset-side conflicts
- [x] FEAT-rtk-minimal-context-output-for-giwt-git.md — rtk minimal-context output for giwt git
- [x] FEAT-zero-shot-command-classifier-seam-prepare-only.md — zero-shot command classifier seam (prepare only)
- [x] FIX-abort-leaves-stale-rebase-head-and-finalize-is-blocked-by-th.md — abort leaves stale REBASE_HEAD and finalize is blocked by the orphan marker
- [x] TASK-add-author-identity-guard-to-commit-merge-paths.md — Add author-identity guard to commit/merge paths
- [x] TASK-colocation-sweep-stranded-tests-gpg-unlock-split-testkit.md — colocation sweep: stranded tests, gpg-unlock split, testkit
- [x] TASK-rebase-must-run-from-the-repo-root-with-no-in-worktree-path-.md — rebase must run from the repo root, with no in-worktree path for agents

git issue: b789ad0
