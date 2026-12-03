// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { spawnSync } from "bun";
import type { WorktreeConfig } from "../utils/config";
import { parseOutFlags, renderRecords } from "../utils/emit";
import { raw } from "../utils/output";
import { runLockSub } from "./deps-lock";

export interface DepOutdated {
  name: string;
  current: string;
  wanted: string;
  latest: string;
  severity: string;
}

function severityFor(current: string, latest: string): string {
  const a = current.split(".");
  const b = latest.split(".");
  if (a[0] !== b[0]) return "high";
  if (a[1] !== b[1]) return "medium";
  return "low";
}

function parseBunOutdated(stdout: string): DepOutdated[] {
  const rows: DepOutdated[] = [];
  let inTable = false;
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    if (/Package.*Current.*Update.*Latest/.test(trimmed)) {
      inTable = true;
      continue;
    }
    if (/^-/.test(trimmed.replace(/\|/g, "").trim())) continue;
    if (!inTable) continue;
    const cells = trimmed
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 4) continue;
    const name = cells[0]!.replace(/\s*\(dev\)$/, "").trim();
    const current = cells[1]!;
    const wanted = cells[2]!;
    const latest = cells[3]!;
    if (name === "Package") continue;
    rows.push({ name, current, wanted, latest, severity: severityFor(current, latest) });
  }
  return rows;
}

function runAuditPm(
  pm: string,
  cwd: string,
): { stdout: string; stderr: string; code: number; missing: boolean; } {
  const cmd = pm === "uv"
    ? ["uv", "audit"]
    : pm === "cargo"
    ? ["cargo", "audit"]
    : ["bun", "audit"];
  let r;
  try {
    r = spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  } catch {
    return { stdout: "", stderr: "", code: 127, missing: true };
  }
  const stdout = new TextDecoder().decode(r.stdout ?? new Uint8Array());
  const stderr = new TextDecoder().decode(r.stderr ?? new Uint8Array());
  const code = r.exitCode ?? 0;
  const missing = code === 127 || /not found|No such file|command not found/i.test(stderr);
  return { stdout, stderr, code, missing };
}

function runPm(pm: string, cwd: string): { stdout: string; stderr: string; code: number; } {
  const cmd = pm === "uv"
    ? ["uv", "pip", "list", "--outdated"]
    : pm === "cargo"
    ? ["cargo", "outdated"]
    : ["bun", "outdated"];
  const r = spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  return {
    stdout: new TextDecoder().decode(r.stdout ?? new Uint8Array()),
    stderr: new TextDecoder().decode(r.stderr ?? new Uint8Array()),
    code: r.exitCode ?? 0,
  };
}

export async function deps(args: string[], config: WorktreeConfig): Promise<void> {
  const { format, rest } = parseOutFlags(args);
  const sub = rest[0];
  if (sub !== "outdated" && sub !== "audit" && sub !== "lock") {
    raw(
      "usage: giwt deps outdated|audit|lock --check [--pm bun|uv|cargo|auto] [--json|--toml|--emoji]",
    );
    return;
  }
  let pm = "bun";
  for (let i = 1; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === "--pm") {
      pm = rest[++i] ?? pm;
    } else if (a.startsWith("--pm=")) {
      pm = a.slice(5);
    }
  }
  if (sub === "lock") return runLockSub({ pm, root: config.repoRoot, rest });
  if (pm === "auto") pm = "bun";
  if (sub === "audit") {
    const { stdout, stderr, missing } = runAuditPm(pm, config.repoRoot);
    if (missing) {
      raw(`warn: ${pm} audit tool not available; skipping`);
      return;
    }
    if (stdout.trim()) raw(stdout.trim());
    if (stderr.trim()) raw(stderr.trim());
    return;
  }
  const { stdout, stderr } = runPm(pm, config.repoRoot);
  let rows: DepOutdated[] = [];
  if (pm === "bun") {
    rows = parseBunOutdated(stdout);
  } else {
    for (const line of stdout.split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 3 && /^[a-zA-Z@]/.test(parts[0]!)) {
        const last = parts[parts.length - 1]!;
        rows.push({
          name: parts[0]!,
          current: parts[1]!,
          wanted: last,
          latest: last,
          severity: "unknown",
        });
      }
    }
  }
  if (stderr.trim() && rows.length === 0) raw(stderr.trim());
  if (format !== "human") {
    raw(renderRecords(rows, format, {}));
  } else {
    if (rows.length === 0) {
      raw("no outdated dependencies");
      return;
    }
    raw("Package\tCurrent\tWanted\tLatest\tSeverity");
    for (const r of rows) raw(`${r.name}\t${r.current}\t${r.wanted}\t${r.latest}\t${r.severity}`);
  }
}
