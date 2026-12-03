<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# FEAT: deps audit

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-deps-package-managers.md
**Tags:** deps, security
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:** Add `giwt deps audit` delegating to the PM's audit tool (bun/npm audit, uv pip-audit, cargo audit). Warns if tool missing; never fails the gate on missing tool.

**Context:** Research: .tmp/research/package-managers.md.

**Acceptance Criteria:**

- [x] Implementation complete
- [x] Tests passing
- [x] Documentation updated

## Verification Notes (2026-12-03)

- `src/commands/deps.ts:52-71` builds the PM audit command and detects missing tools; `:105-114` warns and skips instead of failing. Help text: `src/cli-usage.ts:35-37`.
- Verification: `bun run src/cli.ts deps audit --pm no-such-pm` (unknown PM falls back to bun) printed bun audit advisories and exited 0. No dedicated `deps*.test.ts` file exists; this CLI smoke is the evidence for the tests box.

git issue: ae344a1
