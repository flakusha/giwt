<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# Changelog

All notable changes to giwt are recorded here. The release contract is defined
in [STABILITY.md](STABILITY.md) and the version scope in [README.md](README.md).

## [1.0.0] - 2026-12-05

First stable release. Version moved from 0.1.0 to 1.0.0; the public API and CLI
contract are frozen from this point on. No new feature family was added to make
the release.

### Added

- Document tooling (research round 2026-11-30): strict multi-format
  parse/serialize/convert/check, `document diff` on canonical forms, batch
  directory conversion, and ranked corpus search.
- History search: commit search by patch-id, rename-insensitive fingerprint,
  and fuzzy subject; cross-branch `compare`; opt-in cross-repository dedupe
  report.
- Intercom: durable project-keyed lane claims and append-only events,
  `ls`/`read`/`watch`, loud conflict surfacing, and the optional pijul backend.
- Package-manager interfacing (research round 2026-11-30):
  `deps outdated|audit|lock --check` with read-only posture and a common record
  shape.
- Plan tooling: sharded ticket-index support, `plan matrix`/`validate`/`links`
  gates, metadata normalization, and the backlog/feature-matrix projections.
- Worktree lifecycle: finalize lock with FIFO queue, dev-checkout sync safety,
  jj/pijul finalize backends, and the durable rebase skip ledger.
- Output and admin: layered TOML settings, schema v2 run records and ledger,
  `--json|--toml|--emoji` projections, SPDX tooling, and doctor checks.

### Changed

- `src/index.ts` re-exports are now the frozen 1.0.0 public surface; its stale
  classifier and audit-wiring comments were corrected to match shipped code.
- `README.md`, `STABILITY.md`, and this changelog document the release.

### Fixed

- CLI help coverage: `branches`, `cleanup`, `gpg-unlock`, `prs`, `plan matrix`,
  and `deps audit` are now documented with syntax, flags, and posture.
- The cross-repo 1.0.0 reference in the sharded-index FEAT ticket now names
  loop-lore as the release owner, not giwt.

### Not included

- A2A adapter, PDF/DOCX ingestion, and dependency-graph queries remain
  deliberately skipped from the 2026-11-30 research round.
