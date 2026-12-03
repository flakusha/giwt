<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: deps (package manager interfacing)

**Status:** Done
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** deps, bun, uv, cargo
**Overview:** Uniform `giwt deps` family across bun/uv/cargo for outdated/audit/lock checks

## Overview

Thin uniform adapter over bun/uv/cargo for dependency freshness, security audit,
and lockfile sync verification. Read-only discovery only (no installs/upgrades).
Doctor integration as a warn-only `deps` check gated by manifest presence.

## Linked Tasks

- [x] FEAT-deps-outdated-normalized.md — medium: `giwt deps outdated` with normalized output
- [x] FEAT-deps-audit.md — low: `giwt deps audit` (security advisories, warn if tool missing)
- [x] FEAT-deps-lock-check.md — low: `giwt deps lock --check` (lockfile sync verification)
- [x] FEAT-doctor-deps-check.md — low: warn-only doctor `deps` check id

git issue: (to be filed)

git issue: bb71f9a

## Verification Notes (2026-12-03)

- All four children are Done in `.plan/tickets/index.json`; followups and index sync landed in `ad0dc46` and `0093838`.
- `giwt deps lock --check` (`src/deps/lock.ts`, `src/commands/deps-lock.ts`) and the manifest-gated warn-only `deps` doctor check (`src/doctor/check/deps.ts`) landed in `5b37eac` with `src/deps/lock.test.ts` + `src/doctor/check/deps.test.ts`; 94 targeted tests pass.
**Resolved:** 2026-12-03T08:24:57.595Z Epic closed 2026-12-03: all linked children Done in .plan/tickets/index.json; implementation 5b37eac, ticket closures ad0dc46, index sync 0093838.
