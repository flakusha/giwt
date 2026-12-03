<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# EPIC: ledger redesign

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** ledger, runlog, observability
**Overview:** Make the cross-session ledger and run records canonical, race-free, and lifecycle-complete

## Overview

Ledger schema/append semantics, run-record durability, and truthful dispatcher-to-run-link lifecycle state.

## Linked Tasks

- [x] BUG-bad-config-toml-crashes-every-command-including-readers.md — bad config TOML crashes every command including readers
- [x] BUG-ledger-append-race-drops-records-under-concurrent-agents.md — ledger append race drops records under concurrent agents
- [x] FEAT-cross-repo-fingerprint-ledger.md — cross-repo fingerprint ledger
- [x] FEAT-jj-colocated-history-detectors-on-change-ids-and-evolog.md — jj colocated history detectors on change ids and evolog
- [x] FEAT-ledger-core-canonical-module.md — ledger-core canonical module
- [x] FEAT-ledger-lifecycle-truthfulness-dispatcher-finish-and-run-link.md — ledger lifecycle truthfulness: dispatcher finish and run links
- [x] FEAT-ledger-schema-v2-writer.md — ledger schema v2 writer
- [x] FIX-add-plan-to-ledger-silent-commands.md — add plan to LEDGER_SILENT_COMMANDS
- [x] FIX-ledger-field-hygiene-wrong-branch-empty-branch-double-append.md — ledger field hygiene: wrong branch, empty branch, double append

git issue: 86dd08a
