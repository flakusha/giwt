// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Commit-set comparison over real git patch-ids: a cherry-pick with a
 * different sha/subject must not be reported as a one-sided commit.
 * Scratch repos are removed in afterEach; child git uses isolatedGitEnv().
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHistoryCompare } from "../commands/history-compare";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { compareCommitSets } from "./compare";

const temps: string[] = [];

function git(root: string, args: string[]): string {
  const result = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

function write({ root, rel, text }: { root: string; rel: string; text: string; }): void {
  writeFileSync(join(root, rel), text);
}

function commitAll(root: string, message: string): string {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]).trim();
}

function makeFixture(): { root: string; config: WorktreeConfig; source: string; replay: string; } {
  const root = mkdtempSync(join(scratchRoot(), "giwt-history-compare-"));
  temps.push(root);
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  write({ root, rel: "base.txt", text: "base\n" });
  const base = commitAll(root, "base");
  git(root, ["branch", "other", base]);

  write({ root, rel: "shared.txt", text: "shared change\n" });
  const source = commitAll(root, "shared change");
  write({ root, rel: "left.txt", text: "left\n" });
  commitAll(root, "unique left");
  write({ root, rel: "extra.txt", text: "extra\n" });
  commitAll(root, "extra left");

  git(root, ["checkout", "-q", "other"]);
  git(root, ["cherry-pick", "-n", source]);
  const replay = commitAll(root, "replayed change");
  write({ root, rel: "right.txt", text: "right\n" });
  commitAll(root, "unique right");
  return {
    root,
    source,
    replay,
    config: {
      repoRoot: root,
      worktreeRoot: root,
      treeDir: join(root, "tree"),
      settings: DEFAULT_SETTINGS,
    },
  };
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("compareCommitSets: patch-id dedup", () => {
  test("reports only truly one-sided commits, not a cherry-picked twin", () => {
    const { root } = makeFixture();
    const { aOnly, bOnly } = compareCommitSets({ repoRoot: root, refA: "master", refB: "other" });
    expect(aOnly.map((commit) => commit.subject).sort()).toEqual(["extra left", "unique left"]);
    expect(bOnly.map((commit) => commit.subject)).toEqual(["unique right"]);
  });

  test("the compare command renders the same patch-id diff", async () => {
    const { config } = makeFixture();
    const spy = spyOn(process.stdout, "write").mockImplementation(() => true);
    let output = "";
    try {
      await runHistoryCompare(["master", "other"], config);
      output = spy.mock.calls.map((args) => String(args[0])).join("");
    } finally {
      spy.mockRestore();
    }
    expect(output).toContain("only in master (by patch-id):");
    expect(output).toContain("only in other (by patch-id):");
    expect(output).toContain("unique left");
    expect(output).toContain("extra left");
    expect(output).toContain("unique right");
    expect(output).not.toContain("shared change");
    expect(output).not.toContain("replayed change");
  });
});
