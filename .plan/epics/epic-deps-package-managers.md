<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: deps (package manager interfacing)

**Status:** In Progress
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
- [ ] FEAT-deps-lock-check.md — low: `giwt deps lock --check` (lockfile sync verification)
- [ ] FEAT-doctor-deps-check.md — low: warn-only doctor `deps` check id

git issue: (to be filed)

git issue: bb71f9a

## Verification Notes (2026-12-03)

- `FEAT-deps-outdated-normalized.md` and `FEAT-deps-audit.md` ship in `src/commands/deps.ts:25-114` and `src/cli-usage.ts:35-37`; CLI smoke returned normalized `--json` rows and bun audit advisories.
- `FEAT-deps-lock-check.md` and `FEAT-doctor-deps-check.md` remain open: `src/commands/deps.ts:88-94` accepts only `outdated|audit`, and `src/doctor/check/` has no `deps` check id.
