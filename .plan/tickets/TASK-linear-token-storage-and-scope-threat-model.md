<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors -->

# TASK: Linear token storage and scope threat model

**Status:** Done
**Priority:** low
**Effort:** Small
**Epic:** epic-linear-integrations.md
**Tags:** task, linear, security, threat-model
**Related:** TASK-spike-one-way-linear-link-and-status-push.md
**Caveats:** TOCTOU, security, authorization, parallelism, lock/unlock lifecycle, partial failure, rollback, stale state, data races, idempotency, observability

**Summary:**

Decide where a Linear credential may live, which scopes are permitted, and how expiry/revocation is handled before any link or status-push write path exists.

**Context:**

Dossier §2.1: personal keys and OAuth bearer tokens use different headers; OAuth access tokens live 24 h, refresh tokens 30 d, client-credentials tokens 30 d without refresh; scopes include `read`, `write`, `issues:create`, `comments:create`, `admin`. §4.3 forbids tokens in the repo/config and implicit credential reads in read-only paths; §5 keeps token refresh/revocation statefulness out of the stateless CLI.

**Acceptance Criteria:**

- [x] Threat model records the trust boundary and storage decision (env/OS keyring vs repo file), with repo/config storage explicitly rejected
- [x] Minimal scope set for read-only linking vs opt-in status push; `admin` and `comments:create` denied by default
- [x] Expiry/revocation behavior on 401/403 is defined; no background refresh daemon and no silent retry with a new credential
- [x] No credential is read in `plan validate`, doctor or the `sync` report; no secret is logged or written into run records

## Related

git issue: 21ff89e

- `.tmp/research/linear-and-agentic-task-management.md` §2.1, §4.3, §5
- `TASK-spike-one-way-linear-link-and-status-push.md` (write path gated by this decision)

## Threat model (2026-12-05)

Source: `.tmp/research/linear-and-agentic-task-management.md` §2.1 (`:28-46`), §4.3 (`:114-122`), §5 (`:123-145`), §7 URLs (`:159-162`).

- Trust boundary: the CLI process talking HTTPS to `https://api.linear.app/graphql`. Credentials enter only inside an explicit online command (`--linear-link`/`--apply`); repo files, staged diffs, run records and git issues are untrusted output surfaces. `.plan/*.md` and git issues stay canonical.
- Storage decision: env (`LINEAR_API_KEY`) or an OS keyring handle, read only by that online command. A token in a repo file, `giwt.toml`, `.credentials.env`, any committed/config file, or a shell history entry is explicitly rejected. Never mix `Authorization: <KEY>` with `Bearer <TOKEN>`.
- Scopes: read-only linking needs `read` only; opt-in status push adds `write` (plus `issues:create` only if creation is ever enabled). `admin` and `comments:create` are denied by default and never requested implicitly; scope docs: `https://linear.app/developers/oauth-2-0-authentication.md`.
- 401 = expired/revoked credential: stop, report "re-authenticate", no retry. 403 = insufficient scope or revoked access: stop, report the missing scope, no escalation. No background refresh daemon, no token refresh state, no silent retry with another credential (24 h access / 30 d refresh lifetimes stay out of the stateless CLI).
- `plan validate`, doctor and the `sync` report never read a credential; they work from local index/frontmatter only. Headers, tokens and raw error bodies are redacted from stdout, stderr and `src/utils/runlog.ts` records; only the redacted status class is printed.

## Verification (2026-12-05)

- Threat model recorded above in this git-persisted ticket; git issue 21ff89e is the committed binding.
- Evidence: dossier `:28-46`, `:114-122`, `:123-145`, `:159-162`; no credential, code path or network call added by this closure.
