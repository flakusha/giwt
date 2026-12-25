// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `placement` doctor check: different-repo + EXDEV hazards, warn-only. */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { isolatedGitEnv } from "../../utils/git.ts";
import { scratchRoot } from "../../utils/scratch-tmp.ts";
import { applicableChecks, runDoctorChecks } from "./entry.ts";
import { runPlacement } from "./placement.ts";

function git(root: string, args: string[]): void {
  const res = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (res.exitCode !== 0) throw new Error(res.stderr.toString());
}

function makeRepo(name: string): string {
  const root = mkdtempSync(join(scratchRoot(), name));
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  git(root, ["commit", "-q", "--allow-empty", "-m", "init"]);
  return root;
}

describe("placement doctor check", () => {
  test("treeDir inside a different git repo warns; inside-repo and outside-any-repo do not", () => {
    const root = makeRepo("giwt-placement-check-");
    const other = makeRepo("giwt-placement-other-");
    try {
      const foreignTree = join(other, "tree");
      mkdirSync(foreignTree);
      const res = runPlacement({ repoRoot: root, treeDir: foreignTree });
      expect(res.id).toBe("placement");
      expect(res.ok).toBe(true);
      const hit = res.findings.find((f) => f.rule === "placement-different-repo");
      expect(hit?.severity).toBe("warning");
      expect(hit?.file).toBe(foreignTree);
      expect(hit?.message).toContain(other);
      expect(hit?.message).toContain(foreignTree);
      const ownTree = join(root, "tree");
      mkdirSync(ownTree);
      expect(runPlacement({ repoRoot: root, treeDir: ownTree }).findings).toEqual([]);
      const plain = join(scratchRoot(), `plain-${Date.now()}`);
      mkdirSync(plain);
      try {
        expect(runPlacement({ repoRoot: root, treeDir: plain }).findings).toEqual([]);
      } finally {
        rmSync(plain, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("missing treeDir is handled (inside repo: silent; inside other repo: warns)", () => {
    const root = makeRepo("giwt-placement-check-");
    const other = makeRepo("giwt-placement-other-");
    try {
      expect(runPlacement({ repoRoot: root, treeDir: join(root, "nope", "deep") }).findings)
        .toEqual([]);
      const res = runPlacement({ repoRoot: root, treeDir: join(other, "nope", "deep") });
      expect(res.findings.some((f) => f.rule === "placement-different-repo")).toBe(true);
      expect(runPlacement({ repoRoot: root }).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("cross-device treeDir warns only when devices actually differ", () => {
    const root = makeRepo("giwt-placement-check-");
    try {
      const shm = "/dev/shm";
      if (existsSync(shm) && statSync(shm).dev !== statSync(root).dev) {
        const res = runPlacement({ repoRoot: root, treeDir: shm });
        const hit = res.findings.find((f) => f.rule === "placement-cross-device");
        expect(hit?.severity).toBe("warning");
        expect(hit?.message).toContain("EXDEV");
      }
      expect(runPlacement({ repoRoot: root, treeDir: join(root, "tree") }).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("registers in applicableChecks and runDoctorChecks", async () => {
    const root = makeRepo("giwt-placement-check-");
    const other = makeRepo("giwt-placement-other-");
    try {
      expect(applicableChecks(root)).toContain("placement");
      const report = await runDoctorChecks(root, {
        checks: ["placement"],
        placement: { repoRoot: root, treeDir: join(other, "tree") },
      });
      expect(report.checks).toHaveLength(1);
      expect(report.checks[0]?.id).toBe("placement");
      expect(report.checks[0]?.findings.some((f) => f.rule === "placement-different-repo")).toBe(
        true,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(other, { recursive: true, force: true });
    }
  });
});
