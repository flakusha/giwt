// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpawnFn, SpawnResult } from "../doctor/check/spawn";
import { checkLock, detectLockPm, lockCommand } from "./lock";

const result = (over: Partial<SpawnResult> = {}): SpawnResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  ...over,
});

describe("detectLockPm", () => {
  it("returns null without a manifest and picks by manifest priority", () => {
    const root = mkdtempSync(join(tmpdir(), "giwt-lock-"));
    try {
      expect(detectLockPm(root)).toBeNull();
      writeFileSync(join(root, "Cargo.toml"), "");
      expect(detectLockPm(root)).toBe("cargo");
      writeFileSync(join(root, "pyproject.toml"), "");
      expect(detectLockPm(root)).toBe("uv");
      writeFileSync(join(root, "package.json"), "{}");
      expect(detectLockPm(root)).toBe("bun");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("lockCommand", () => {
  it("uses read-only verification commands", () => {
    expect(lockCommand("bun")).toEqual(["bun", "install", "--frozen-lockfile", "--dry-run"]);
    expect(lockCommand("uv")).toEqual(["uv", "lock", "--check", "--offline"]);
    expect(lockCommand("cargo")).toContain("--locked");
    expect(lockCommand("cargo")).toContain("--offline");
    expect(lockCommand("cargo")).not.toContain("build");
  });
});

describe("checkLock", () => {
  it("reports in-sync exit 0 and passes root as cwd", async () => {
    let seenCwd = "";
    const spawn: SpawnFn = (_cmd, cwd) => {
      seenCwd = cwd;
      return result();
    };
    const out = await checkLock({ pm: "bun", root: "/repo", spawn });
    expect(out.ok).toBe(true);
    expect(out.missing).toBe(false);
    expect(seenCwd).toBe("/repo");
  });

  it("reports out-of-sync with the tool's stderr tail", async () => {
    const spawn: SpawnFn = () => result({ exitCode: 1, stderr: "lockfile needs update" });
    const out = await checkLock({ pm: "uv", root: "/repo", spawn });
    expect(out.ok).toBe(false);
    expect(out.missing).toBe(false);
    expect(out.detail).toBe("lockfile needs update");
  });

  it("treats a missing tool as skip, not failure of the repo", async () => {
    const spawn: SpawnFn = () => result({ exitCode: 127, stderr: "cargo: command not found" });
    const out = await checkLock({ pm: "cargo", root: "/repo", spawn });
    expect(out.missing).toBe(true);
    expect(out.ok).toBe(false);
  });

  it("surfaces a spawn throw and a timeout as distinct outcomes", async () => {
    const throwing: SpawnFn = () => {
      throw new Error("spawn ENOENT");
    };
    expect((await checkLock({ pm: "bun", root: "/repo", spawn: throwing })).missing).toBe(true);
    const timed: SpawnFn = () => result({ exitCode: -1, timedOut: "timed out after 30000ms" });
    const out = await checkLock({ pm: "bun", root: "/repo", spawn: timed });
    expect(out.timedOut).toBe(true);
    expect(out.detail).toBe("timed out after 30000ms");
  });
});
