<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# FEAT: support sharded ticket index for sync and plan gates

**Status:** Done
**Priority:** high
**Effort:** Large
**Epic:** epic-plan-tooling.md
**Tags:** tickets, sync, plan
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Add first-class read/write support for a sharded `.plan/tickets/index.json` layout so consuming repos can split a multi-megabyte index into per-type shards without changing call sites. Legacy single-file repos must stay byte-for-byte compatible.

**Context:**

Operator ruling 2026-11-19: loop-lore must split its tracked `.plan/tickets/index.json` (about 2.2 MB, rewritten on every plan sync) into per-type shards before **loop-lore's** 1.0.0 — a loop-lore release prerequisite, not a giwt release target. giwt owns the sync/index tooling, so this is the prerequisite for loop-lore's `TASK-split-ticket-index-before-1-0-0` (git issue `f7e7988`).

This reverses the 2026-10-04 decision in `TASK-shard-tickets-index-or-stop-per-branch-index-commits` (461e906), which chose regen-only (direction 2) instead of sharding. The linked-worktree write deferral and post-merge reconciliation from that decision must remain intact.

Alternatives: keep the monolith and accept churn; or let each repo patch giwt locally — both rejected because they leave the writer outside the tool and break linked-worktree safety.

**Scope:**

- Auto-detect legacy single index.json vs sharded layout through a small manifest (layout version, shard list, counts/checksums); no extra flag at call sites.
- Shards are per ticket-type prefix, so branches touching different types write disjoint files and the single-file churn disappears.
- One reader/writer used by `giwt sync` (check and `--fix`), the `plan validate` tickets gate, `plan matrix`/`report`/`links`, the metadata/normalization commands, and finalize post-merge reconciliation.
- Migration from a tracked single index.json to shards via explicit `giwt sync --migrate-shards`: atomic, idempotent, and fail-closed on missing or corrupt shards (never degrade to an empty index).
- Linked-worktree guard from the 461e906 decision still applies: fix-mode writes are deferred to the target branch, not committed per branch.
- Legacy repos keep current behavior byte-for-byte.

**Acceptance Criteria:**

- [x] Fixture with two or more type shards: `giwt sync` check and `--fix` read, reconcile, and write shards; `plan validate`, `plan matrix`, `plan report`, and `plan links` green against them.
- [x] Corrupt/missing shard and malformed manifest fail closed with path-specific errors; no silent empty index.
- [x] Migration from single index.json to shards loses no entries, leaves no tracked monolith, and a rerun is a no-op.
- [x] Regression test proves two branches touching different ticket types produce no index conflict.
- [x] Linked-worktree test proves canonical shard writes are reported deferred and performed only by post-merge reconciliation.
- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

**Caveats:** TOCTOU: shard writes must be atomic across files. Security: manifest paths must stay inside the tickets dir. Authorization: n/a. Parallelism: branches touch disjoint shard paths by construction. Partial failure: all shards roll back together. Rollback: restore the single-file index from git. Observability: `sync` report names the active layout and shard count.

**Related:** loop-lore `TASK-split-ticket-index-before-1-0-0` (f7e7988), `TASK-shard-tickets-index-or-stop-per-branch-index-commits` (461e906).

**Resolved:** 2026-11-29 registry-driven close: git issue e5772b8 (registry tip: cfc2c0a Konstantin Fedotov Close issue)

## Verification (2026-12-05)

All eight acceptance boxes were verified against `032c3c95e4376389708f6d23e7fb18b967a5b11f` (21 files, +959/-161):

- Fixture/commands: `src/tickets/index-store.test.ts:147-183` builds three per-type shards; every consumer reads via `readIndexStore` (sync-registry.ts:221, validate/orphan-gate.ts:51, feature-matrix.ts:255, report.ts:53, interconnect/resolve.ts:66) and writes via `writeIndexStore` (sync-index-write.ts:30); sync reports layout and binds issues (`src/commands/sync.ts:109-130`).
- Fail-closed: `index-store.ts:85-97,118-130` names the shard/manifest path on missing shard, checksum/count mismatch, duplicate, malformed manifest, or traversal; tests `:237-299,464-491`.
- Migration: `index-store.ts:232-257` atomic one-way with rollback; tests `:147-212` (lossless, monolith + stamp removed, rerun no-op) and `:505-515`.
- Disjoint writes: test `:302-359` proves a BUG-only write leaves the TASK shard byte-identical and the union is preserved; `src/plan/reconcile-conflicts/generated.ts:122-147` merges shards independently.
- Linked worktree: `index-store.ts:207-213` defers with a logged message; tests `:379-429` prove no shard/manifest write even when sharded; post-merge repair `generated.ts:43,147` calls `refreshShardManifest`.
- Implementation/tests/docs: 516-line `index-store.test.ts` suite; `bun run check` 2760 pass / 0 fail; AGENTS.md:16 and `src/cli-usage.ts:104` document the layout and `--migrate-shards`.
