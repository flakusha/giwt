<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# TASK: Linear token storage and scope threat model

**Status:** Not Started
**Priority:** low
**Effort:** Small
**Epic:** epic-foreign-task-registries.md
**Tags:** task, linear, security, threat-model
**Related:** TASK-spike-one-way-linear-link-and-status-push.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Decide where a Linear credential may live, which scopes are permitted, and how expiry/revocation is handled before any link or status-push write path exists.

**Context:**

Dossier §2.1: personal keys and OAuth bearer tokens use different headers; OAuth access tokens live 24 h, refresh tokens 30 d, client-credentials tokens 30 d without refresh; scopes include `read`, `write`, `issues:create`, `comments:create`, `admin`. §4.3 forbids tokens in the repo/config and implicit credential reads in read-only paths; §5 keeps token refresh/revocation statefulness out of the stateless CLI.

**Acceptance Criteria:**

- [ ] Threat model records the trust boundary and storage decision (env/OS keyring vs repo file), with repo/config storage explicitly rejected
- [ ] Minimal scope set for read-only linking vs opt-in status push; `admin` and `comments:create` denied by default
- [ ] Expiry/revocation behavior on 401/403 is defined; no background refresh daemon and no silent retry with a new credential
- [ ] No credential is read in `plan validate`, doctor or the `sync` report; no secret is logged or written into run records

## Related

git issue: 21ff89e

- `.tmp/research/linear-and-agentic-task-management.md` §2.1, §4.3, §5
- `TASK-spike-one-way-linear-link-and-status-push.md` (write path gated by this decision)
