<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: document tooling (diff, batch conversion, search)

**Status:** Not Started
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

- [ ] FEAT-document-diff-across-formats.md — medium: normalize both inputs to a canonical form, then diff
- [ ] FEAT-document-batch-conversion.md — low: `--glob`/dir mode for `giwt document convert`
- [ ] FEAT-document-semantic-search.md — medium: search over converted markdown content

git issue: (to be filed)

git issue: 41d21fe
