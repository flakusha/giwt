<!-- SPDX-License-Identifier: AGPL-3.0-or-later-->
<!-- SPDX-FileCopyrightText: 2026 giwt Contributors-->

# Stability guarantees

Applies from giwt 1.0.0 onward. See [README.md](README.md) for release scope.

## Public surface

- Library: the named exports of `src/index.ts`, reached through the package
  `exports` map: `.` (`giwt`), `./document`, and `./package.json`.
- CLI: the `giwt` bin (`src/cli.ts`) and the help bodies in `src/cli-usage.ts`
  (`giwt help <command>` or `giwt <command> --help`).
- Machine data: the record shapes emitted under `--json`, `--toml`, and
  `--emoji`, plus the outcome-line contract below.
- Everything else is internal. Deep imports such as `giwt/src/...`, or direct
  imports of `src/**` module paths, are unsupported and may change or disappear
  in any release.

## Semver and deprecation

- MAJOR: a breaking change to a named export, CLI syntax, payload shape, or
  exit-code contract.
- MINOR: a backwards-compatible addition (new export, command, flag, or field).
- PATCH: bug fixes and documentation-only changes.
- A removal is announced first in a MINOR release with a runtime or help-text
  warning, then removed in the next MAJOR. A rename keeps the old name as a
  deprecated alias for that window. No silent contract changes.

## CLI stdout contract

`log()` writes level-gated human messages (debug/info/success to stdout,
warn/error to stderr); `raw()` writes payload data byte-stable. Commands that
emit an outcome line do so exactly once, as their last line:

```text
ok <cmd> <summary> · run <id-prefix>
fail <cmd> <summary> · run <id-prefix>
```

In machine formats the outcome line moves to stderr so stdout carries only the
payload; pure listing/report commands may omit it. `giwt runs` resolves the run
ID prefix. Consumers must parse the outcome line separately from the payload
and must not depend on the wording of `<summary>`.

## `--json` payload contract

- `--json` emits one compact JSON document; `--toml` a TOML document; `--emoji`
  one line per record. JSON wins when multiple format flags are supplied.
- Records are flat objects whose fields are documented per command in that
  command's help. New fields may be added in a MINOR release: ignore unknown
  fields.
- Missing optional values are omitted or null, never replaced with invented
  defaults.
- Log messages and the outcome line are not part of the JSON document.

## Exit codes

- `0`: command completed, including read-only reports with no findings.
- `1`: a thrown handler error or an explicit failure (audit finding,
  out-of-sync lockfile, stale check, failed gate, cold GPG cache).
- `giwt git|jj|pijul` passthrough returns the wrapped tool's exit code.
- A mutating command that reaches its outcome step emits the `fail` line before
  exiting non-zero; a throw before that step is reported through `log("error")`
  and still exits 1.

## Not guaranteed

- Internal module paths, private helpers, and the deep imports listed above.
- Exact human wording, color, table spacing, banner text, or log ordering.
- Run-directory names, ledger JSONL internals, and generated `.plan/` artifacts.
- Third-party tool availability (`gh`, `uv`, `cargo`, `jj`, `pijul`, audit
  tools): a missing tool is reported and the command degrades as documented.
- Upstream jj/pijul beta floors; those track the tools, not giwt's semver.
- The features explicitly excluded in [README.md](README.md): A2A adapter,
  PDF/DOCX ingestion, dependency-graph queries.
