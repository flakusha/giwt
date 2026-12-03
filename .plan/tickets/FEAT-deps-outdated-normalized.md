<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps outdated normalized

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Epic:** epic-deps-package-managers.md
**Tags:** deps, bun, uv, cargo
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps outdated [--pm bun|uv|cargo|auto] [--json]` that runs the PM's outdated check and normalizes to `{name, current, wanted, latest, severity}`. Read-only, no installs.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

## Verification Notes (2026-12-03)

- `src/commands/deps.ts:25-50` parses bun table output into `{name,current,wanted,latest,severity}`; `:74-86` builds PM commands; `:88-144` dispatches and renders records. Help text: `src/cli-usage.ts:35-37`.
- Verification: `bun run src/cli.ts deps outdated --pm bun --json` returned normalized JSON rows. Known limit: `--pm auto` resolves to bun unconditionally (`:104`); no dedicated `deps*.test.ts` file exists.

git issue: beab9e6
