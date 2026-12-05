<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: 1.0.0 release readiness

**Status:** Not Started
**Priority:** high
**Effort:** Medium
**Type:** epic
**Tags:** release, stability, plan
**Overview:** Define the 1.0.0 contract, document stability, and make plan and help state truthful before tagging 1.0.0.

## Overview

There is no explicit giwt 1.0.0 target in this repo: `package.json:4` still
says `0.1.0`, neither `README.md` nor `CHANGELOG.md` exists at the root, and
the only 1.0.0 strings are loop-lore release prerequisites and the pinned pijul
beta floor. The 1.0.0 definition below is therefore an inference, not a
recorded commitment.

All 248 tickets and 12 epics are Done and the 2026-11-30 research round is
shipped. The remaining release work is documentation and truth-in-planning,
not more feature surface. Explicit research skips (A2A adapter, PDF/DOCX
ingestion, dependency-graph queries) stay skipped.

## Linked Tasks

- [ ] TASK-define-1-0-0-release-scope-and-changelog.md — declare the release contract, bump version, add changelog/README
- [ ] TASK-document-public-api-and-cli-stability-guarantees.md — define what 1.0.0 promises for exports, stdout, and exit codes
- [ ] TASK-close-cli-help-coverage-gaps-before-1-0-0.md — fill empty help bodies and missing subcommand synopses
- [ ] FIX-reconcile-unticked-acceptance-criteria-in-done-tickets.md — make Done tickets, epics, and index keys tell the truth

git issue: f5d2642
