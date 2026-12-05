<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# giwt

Bun-only CLI and library for git worktree, GPG-signed commit, and git-issue
(ticket) management in multi-agent workflows. It routes VCS operations through
one backend seam (git, jj, pijul), keeps run records under the repo root, and
shares an agent ledger across worktrees.

## Install

Requires Bun 1.2 or newer. From a checkout of this repository:

```sh
bun install
```

Use `bun link` to expose the `giwt` binary on your PATH, or
`bun run build:bin` to build a standalone `bin/giwt`. `bun install` also
regenerates the untracked `.plan/` artifacts via its `postinstall` script.

## CLI entry points

- `giwt` (the package `bin`, `src/cli.ts`) — `bun run giwt -- help` lists commands.
- `giwt help <command>` or `giwt <command> --help` — per-command usage and flags.
- `giwt --version` — currently 1.0.0.
- Library: `import { loadConfig, main, runSync } from "giwt"` — see
  [STABILITY.md](STABILITY.md) for the supported surface.
- Command families: `new`/`commit-wt`/`finalize` (worktree lifecycle),
  `ticket`/`sync`/`plan` (plan truth), `git`/`jj`/`pijul` (policy-gated
  passthrough), `doctor`/`verify` (gates), and
  `document`/`history`/`intercom`/`deps` (research-round additions).

## 1.0.0 scope

1.0.0 is the first stability release. It freezes the surface described in
[STABILITY.md](STABILITY.md); it does not add a new feature family. The features
included come from the 2026-11-30 research rounds and the plan-tooling work
already marked Done:

- Document tooling: strict multi-format parse/serialize/convert/check,
  `document diff`, batch conversion, ranked search.
- History search: commit search by patch-id, fingerprint, and subject;
  cross-branch `compare`; opt-in cross-repo dedupe.
- Intercom: durable lane claims and append-only events, `ls`/`read`/`watch`,
  loud conflict surfacing.
- Package-manager interfacing: `deps outdated|audit|lock --check`, read-only.
- Plan tooling: sharded ticket index, `matrix`/`validate`/`links` gates,
  metadata normalization.
- Worktree lifecycle: finalize lock and FIFO queue, dev-checkout safety,
  jj/pijul backends, durable rebase skip ledger.
- Output/admin: layered settings, schema v2 ledger and run records, machine
  formats, SPDX and doctor checks.

Exit criteria for this release:

- `package.json` version is 1.0.0 and [CHANGELOG.md](CHANGELOG.md) records the
  shipped rounds.
- The public surface is documented; this release changes no export and no
  command handler.
- `bun run check`, `bunx tsc --noEmit`, `bun run giwt plan validate`,
  `bun run giwt sync` (report mode), and per-command help smoke are green.

Explicit exclusions — these stay skipped:

- A2A adapter for intercom (spec still moving).
- PDF/DOCX ingestion in `giwt document` (convert externally, then normalize).
- Dependency-graph queries in `giwt deps` (knip/deep-mode already covers them).

The 1.0.0 reference in
[FEAT-support-sharded-ticket-index-for-sync-and-plan-gates.md](.plan/tickets/FEAT-support-sharded-ticket-index-for-sync-and-plan-gates.md)
is a loop-lore release prerequisite, not a giwt target. The pinned pijul beta
floor is an upstream version, also unrelated to this release.

## Configuration

Settings layer from defaults < `~/.config/giwt/config.toml` < `giwt.toml` <
environment. See `AGENTS.md` for the schema and the full architecture map.

## License

AGPL-3.0-or-later. SPDX headers are required on every file.
