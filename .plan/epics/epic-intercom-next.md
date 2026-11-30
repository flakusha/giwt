<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: intercom next (watch, conflict surfacing)

**Status:** Not Started
**Priority:** medium
**Effort:** Medium
**Type:** epic
**Tags:** intercom, agents, awareness
**Overview:** Push-based awareness and graceful conflict handling for inter-agent coordination

## Overview

`src/intercom/` ships claim/done/ls/read/gc with O_EXCL claims + O_APPEND events.
This epic covers push-based awareness (file watcher) and graceful conflict retry,
reusing the FIFO ticket pattern from the finalize lock.

## Linked Tasks

- [ ] FEAT-intercom-watch-push-awareness.md — medium: `intercom watch` via file watcher
- [ ] FEAT-intercom-conflict-retry.md — low: wait/retry with backoff on double-claim

git issue: (to be filed)

git issue: 4f1ee0f
