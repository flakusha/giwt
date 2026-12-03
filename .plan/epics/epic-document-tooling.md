<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: document tooling (diff, batch conversion, search)

**Status:** Done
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

- All three children are Done in `.plan/tickets/index.json`; the docs/help follow-up `TASK-docs-agents-help-generation.md` closed in `ad0dc46` and the index synced in `0093838`.
- `giwt document diff/search` and directory `convert` ship in `src/commands/document.ts` + `src/commands/document-helpers.ts`, with help in `src/cli-usage.ts` (documented in `5b37eac`); `bun test src/document/document.test.ts` passed 14/14 and CLI smoke covered diff/search.
**Resolved:** 2026-12-03T08:24:58.097Z Epic closed 2026-12-03: all linked children Done in .plan/tickets/index.json; implementation 5b37eac, ticket closures ad0dc46, index sync 0093838.
