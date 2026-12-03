<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# EPIC: intercom next (watch, conflict surfacing)

**Status:** Done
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

- [x] FEAT-intercom-watch-push-awareness.md — medium: `intercom watch` via file watcher
- [x] FEAT-intercom-conflict-retry.md — low: wait/retry with backoff on double-claim

git issue: (to be filed)

git issue: 4f1ee0f

## Verification Notes (2026-12-03)

- Both children are Done in `.plan/tickets/index.json`; closures landed in `ad0dc46` and the index sync in `0093838`.
- `5b37eac` adds `intercom watch` (`src/intercom/watch.ts`, `src/intercom/cmd-watch.ts`) and `claim --wait` bounded-jitter retry (`src/intercom/claim-retry.ts`) with `src/intercom/watch.test.ts` + `src/intercom/claim-retry.test.ts`; 94 targeted tests pass.
**Resolved:** 2026-12-03T08:24:59.111Z Epic closed 2026-12-03: all linked children Done in .plan/tickets/index.json; implementation 5b37eac, ticket closures ad0dc46, index sync 0093838.
