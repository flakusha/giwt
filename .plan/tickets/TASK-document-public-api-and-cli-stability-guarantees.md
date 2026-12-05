<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# TASK: document public API and CLI stability guarantees

**Status:** Done
**Priority:** high
**Effort:** Medium
**Epic:** epic-1-0-release-readiness.md
**Tags:** api, stability
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Publish the 1.0.0 stability contract for src/index.ts re-exports, package.json exports, stdout contract, exit codes, and --json payloads.

**Context:** src/index.ts:6 and :15-16 call re-exports a compatibility promise; AGENTS.md:78 repeats it. Drift already exists: src/index.ts:21 names classifyGitInvocation as part of the contract but src/index.ts:284 exports only classifyGit (the positional primitive is at src/git/policy.ts:143). src/index.ts:201-203 still says audit detectors await a later wiring workstream though src/commands/history.ts wires them. AGENTS.md:69 pins the one-line stdout contract. No semver or compatibility document exists in .plan/tickets.

**Acceptance Criteria:**

- [x] Short stability policy in-repo: public surface scope, semver rules, deprecation path, and what is explicitly not guaranteed
- [x] Fix the two stale src/index.ts comments so docs match the shipped exports and wiring; no symbol additions or removals
- [x] Audit the package.json exports map against the policy; deep-import paths remain explicitly unsupported
- [x] Document the CLI stdout outcome line, --json payload contract, and exit-code expectations as part of the promise
- [x] Existing Done API tickets remain valid; no new exports added

## Verification (2026-12-05)

Shipped in `b11e80c`: STABILITY.md defines the public surface, semver/deprecation rules, CLI stdout outcome line, `--json` payload contract, and exit codes; deep imports are explicitly unsupported. src/index.ts:22 and :201-203 now match the shipped `classifyGit` export and history-audit wiring. package.json:8-12 exports map is `.`, `./document`, `./package.json` — exactly the documented surface. No export added or removed.
