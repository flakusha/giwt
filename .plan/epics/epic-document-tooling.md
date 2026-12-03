<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: document tooling (diff, batch conversion, search)

**Status:** In Progress
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** document, diff, conversion
**Overview:** Cross-format document diff, batch conversion, and semantic search over converted docs

## Overview

`src/document/` already ships html/json/markdown/toml/xml/yaml conversion with a
strict multi-format API + CLI. This epic covers the next layer: comparing documents
across formats, batch conversion, and search over converted content.

## Linked Tasks

- [x] FEAT-document-diff-across-formats.md — medium: normalize both inputs to a canonical form, then diff
- [x] FEAT-document-batch-conversion.md — low: `--glob`/dir mode for `giwt document convert`
- [x] FEAT-document-semantic-search.md — medium: search over converted markdown content

git issue: (to be filed)

git issue: 41d21fe

## Verification Notes (2026-12-03)

- All three children ship in `src/commands/document.ts:90-273`, `src/commands/document-helpers.ts:56-92`, `src/document/index.ts`, with help text in `src/cli-usage.ts:38-45`; `bun test src/document/document.test.ts` passed 14/14 and CLI smoke covered diff/search.
- `src/commands/document.ts:146-252` carries four identical search blocks (dead code); `TASK-docs-agents-help-generation.md` still tracks broader docs/help follow-up.
