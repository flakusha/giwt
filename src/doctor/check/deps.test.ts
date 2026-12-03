// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpawnResult } from "../check/spawn.ts";
import { runDepsCheck } from "./deps.ts";
import { applicableChecks, checkExitCode, runDoctorChecks } from "./entry.ts";

function fixture(manifest: string | null): string {
  const root = mkdtempSync(join(tmpdir(), "giwt-doctor-deps-"));
  if (manifest !== null) writeFileSync(join(root, manifest), "{}");
  return root;
}

const out = (code: number): SpawnResult => ({ exitCode: code, stdout: "", stderr: "lock stale" });

describe("deps doctor check", () => {
  it("skips when no manifest exists", async () => {
    const root = fixture(null);
    try {
      const result = await runDepsCheck(root, () => out(0));
      expect(result.skipped).toBe("no dependency manifest found");
      expect(applicableChecks(root)).not.toContain("deps");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a stale lockfile as a warning that never fails the report", async () => {
    const root = fixture("package.json");
    try {
      expect(applicableChecks(root)).toContain("deps");
      const report = await runDoctorChecks(root, {
        checks: ["deps"],
        spawn: () => out(1),
      });
      const check = report.checks[0];
      expect(check?.id).toBe("deps");
      expect(check?.findings[0]?.severity).toBe("warning");
      expect(checkExitCode(report)).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("notes a missing lock tool without a finding", async () => {
    const root = fixture("Cargo.toml");
    try {
      const result = await runDepsCheck(root, () => ({
        exitCode: 127,
        stdout: "",
        stderr: "cargo: command not found",
      }));
      expect(result.findings).toEqual([]);
      expect(result.notes?.[0]).toContain("unavailable");
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("notes a timed-out lock check without a finding", async () => {
    const root = fixture("pyproject.toml");
    try {
      const result = await runDepsCheck(root, () => ({
        exitCode: 1,
        stdout: "",
        stderr: "",
        timedOut: "lock check timed out",
      }));
      expect(result.findings).toEqual([]);
      expect(result.notes?.[0]).toContain("timed out");
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("notes an in-sync lockfile", async () => {
    const root = fixture("Cargo.toml");
    try {
      const result = await runDepsCheck(root, () => out(0));
      expect(result.findings).toEqual([]);
      expect(result.notes?.[0]).toContain("lockfile in sync");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
