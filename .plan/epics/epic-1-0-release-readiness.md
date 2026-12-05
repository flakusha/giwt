<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: 1.0.0 release readiness

**Status:** Done
**Priority:** high
**Effort:** Medium
**Type:** epic
**Tags:** release, stability, plan
**Overview:** Define the 1.0.0 contract, document stability, and make plan and help state truthful before tagging 1.0.0.

## Overview

At filing time giwt had no recorded 1.0.0 target: `package.json:4` said
`0.1.0`, neither `README.md` nor `CHANGELOG.md` existed at the root, and the
only 1.0.0 strings were loop-lore release prerequisites and the pinned pijul
beta floor, so the scope was an inference. Commit `b11e80c` recorded the
outcome: `package.json:4` is 1.0.0 and README.md, STABILITY.md, and CHANGELOG.md
document the release contract, stability guarantees, and shipped rounds. The
loop-lore 1.0.0 reference in the sharded-index FEAT ticket is loop-lore's
release prerequisite, not a giwt target.

All 253 index entries (240 tickets and 13 epics) are Done and the 2026-11-30
research round is shipped. Release documentation and truth-in-planning are
complete; 1.0.0 added no feature surface. Explicit research skips (A2A adapter,
PDF/DOCX ingestion, dependency-graph queries) stay skipped.

## Linked Tasks

- [x] TASK-define-1-0-0-release-scope-and-changelog.md — declare the release contract, bump version, add changelog/README
- [x] TASK-document-public-api-and-cli-stability-guarantees.md — define what 1.0.0 promises for exports, stdout, and exit codes
- [x] TASK-close-cli-help-coverage-gaps-before-1-0-0.md — fill empty help bodies and missing subcommand synopses
- [x] FIX-reconcile-unticked-acceptance-criteria-in-done-tickets.md — make Done tickets, epics, and index keys tell the truth

git issue: f5d2642

## Verification (2026-12-05)

All four linked tasks are Done with acceptance boxes ticked and per-ticket evidence recorded. Code/docs shipped in `b11e80c`; plan truth reconciled in `440f4a7` (from worktree commit `dc381f1bb`); this closeout is `.plan/`-only.
