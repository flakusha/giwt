<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: SPDX compliance

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** spdx, licensing, compliance
**Overview:** Make SPDX headers and licensing metadata consistent across plan documents and generated files

## Overview

Licensing checks cover REUSE metadata decisions, generated document headers, and validator coverage for every tracked file.

## Linked Tasks

- [x] BUG-checkheader-does-not-strip-the-comment-suffix-so-every-html-.md — checkHeader does not strip the comment suffix, so every HTML/CSS SPDX header reads as a bogus license id
- [x] BUG-generated-plan-files-stamped-with-giwt-s-own-agpl-header-in-.md — generated .plan/ files stamped with giwt's own AGPL header in consuming repos
- [x] BUG-gettrackedfiles-default-git-runner-throws-on-every-invocatio.md — getTrackedFiles default git runner throws on every invocation: whole-tree spdx-check never checks a file
- [x] FEAT-repo-wide-spdx-header-check-covering-every-tracked-file-and-.md — repo-wide SPDX header check covering every tracked file and both SPDX tokens
- [x] FEAT-reuse-toml-precedence-override-semantics-decision.md — REUSE.toml precedence override semantics decision

git issue: dc435d9
