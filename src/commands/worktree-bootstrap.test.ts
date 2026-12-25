// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Backend guard for the shared create/new-branch worktree bootstrap. */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { bootstrapWorktree } from "./worktree-bootstrap";

describe("bootstrapWorktree backend guard", () => {
  test("non-git backend refuses before any filesystem or git mutation", async () => {
    const repoRoot = mkdtempSync(join(scratchRoot(), "giwt-bootstrap-guard-"));
    const treeDir = join(repoRoot, "tree");
    try {
      const config: WorktreeConfig = {
        repoRoot,
        worktreeRoot: repoRoot,
        treeDir,
        settings: { ...DEFAULT_SETTINGS, vcs: { backend: "pijul" } },
      };
      let message = "";
      try {
        await bootstrapWorktree({
          config,
          wtPath: join(treeDir, "feature"),
          branch: "feature",
          hooksReason: "test",
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("giwt worktree bootstrap");
      expect(message).toContain("[vcs] backend = \"pijul\"");
      expect(existsSync(treeDir)).toBe(false);
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  describe("bootstrapWorktree custom tree-dir parent", () => {
    test("creates the wtPath parent when it is not config.treeDir", async () => {
      const repoRoot = mkdtempSync(join(scratchRoot(), "giwt-bootstrap-nested-"));
      const run = (args: string[]) => {
        const p = Bun.spawnSync(["git", "-C", repoRoot, ...args], {
          stdout: "pipe",
          stderr: "pipe",
        });
        if (p.exitCode !== 0) throw new Error(p.stderr.toString());
      };
      try {
        run(["init", "-q", "-b", "master", "."]);
        run(["config", "user.email", "giwt-test@localhost"]);
        run(["config", "user.name", "giwt test"]);
        run(["config", "commit.gpgsign", "false"]);
        run(["commit", "-q", "--allow-empty", "-m", "init"]);
        run(["branch", "feature"]);
        const config: WorktreeConfig = {
          repoRoot,
          worktreeRoot: repoRoot,
          treeDir: join(repoRoot, "tree"),
          settings: DEFAULT_SETTINGS,
        };
        const wtPath = join(repoRoot, "deep", "nested", "feat");
        await bootstrapWorktree({ config, wtPath, branch: "feature", hooksReason: "test" });
        expect(existsSync(join(wtPath, ".git"))).toBe(true);
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
      }
    });
  });
});
