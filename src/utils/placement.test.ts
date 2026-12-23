// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * P0 placement: worktrees living outside the configured treeDir (sibling
 * root via [paths] tree) must still resolve by directory name, be seen by
 * the cleanup/report/abort scanners, and the ledger must follow
 * [paths] ledger_dir when pinned. Real scratch repos (mkdtemp under the
 * repo scratch root) driven by the real git binary.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { abort } from "../commands/abort";
import { execute as cleanup } from "../commands/cleanup";
import { findStagingDirs } from "../commands/finalize/staging-tree";
import { report } from "../commands/report";
import { ledgerDirOf, loadConfig, resolveBranch, type WorktreeConfig } from "./config";
import { isolatedGitEnv } from "./git";
import { appendLedger, readLedger } from "./ledger";
import { setOutputFormat } from "./output";
import { scratchRoot } from "./scratch-tmp";
import { DEFAULT_SETTINGS } from "./settings";
import { discoverWorktreeDirs } from "./worktree-discovery";

let outSpy: { mockRestore: () => void; } | null = null;
let errSpy: { mockRestore: () => void; } | null = null;
let chunks: string[] = [];

function capture(): void {
  chunks = [];
  const push = (chunk: unknown): boolean => {
    chunks.push(String(chunk));
    return true;
  };
  outSpy = spyOn(process.stdout, "write").mockImplementation(push as never);
  errSpy = spyOn(process.stderr, "write").mockImplementation(push as never);
}

function captured(): string {
  return chunks.join("");
}

afterEach(() => {
  outSpy?.mockRestore();
  errSpy?.mockRestore();
  outSpy = null;
  errSpy = null;
  chunks = [];
  process.exitCode = 0;
});

function git(root: string, args: string[]): string {
  const proc = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString().trim()}`);
  }
  return proc.stdout.toString().trim();
}

interface Fixture {
  root: string;
  siblingRoot: string;
  treeDir: string;
  config: WorktreeConfig;
}

function makeRepo(): Fixture {
  process.env.NO_COLOR = "1";
  setOutputFormat("simple");
  const root = mkdtempSync(join(scratchRoot(), "giwt-placement-"));
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  git(root, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const siblingRoot = join(dirname(root), `${basename(root)}.tree`);
  mkdirSync(siblingRoot, { recursive: true });
  const treeDir = join(root, "tree");
  mkdirSync(treeDir);
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: DEFAULT_SETTINGS,
  };
  return { root, siblingRoot, treeDir, config };
}

function teardown({ root, siblingRoot }: Fixture): void {
  rmSync(root, { recursive: true, force: true });
  rmSync(siblingRoot, { recursive: true, force: true });
}

describe("placement-agnostic discovery", () => {
  test("discoverWorktreeDirs unions treeDir dirs and registered sibling worktrees, deduped, main excluded", () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-in"]);
      git(fx.root, ["branch", "feat-out"]);
      const inPath = join(fx.treeDir, "feat-in");
      const outPath = join(fx.siblingRoot, "feat-out");
      git(fx.root, ["worktree", "add", "-q", inPath, "feat-in"]);
      git(fx.root, ["worktree", "add", "-q", outPath, "feat-out"]);
      const dirs = discoverWorktreeDirs(fx.config);
      expect(dirs.map((d) => d.path).sort()).toEqual([inPath, outPath].sort());
      expect(dirs.map((d) => d.name).sort()).toEqual(["feat-in", "feat-out"]);
    } finally {
      teardown(fx);
    }
  });
});

describe("resolveBranch under sibling placement", () => {
  test("finds the branch via an explicitly configured treeDir", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, [
        "worktree",
        "add",
        "-q",
        "-b",
        "feat/x",
        join(fx.siblingRoot, "feat-x"),
        "master",
      ]);
      expect(await resolveBranch(fx.root, "feat-x", fx.siblingRoot)).toBe("feat/x");
    } finally {
      teardown(fx);
    }
  });

  test("finds the branch via a sibling [paths] tree with no treeDir argument", async () => {
    const fx = makeRepo();
    try {
      writeFileSync(
        join(fx.root, "giwt.toml"),
        `[paths]\ntree = "../${basename(fx.siblingRoot)}"\n`,
      );
      git(fx.root, [
        "worktree",
        "add",
        "-q",
        "-b",
        "feat/y",
        join(fx.siblingRoot, "feat-y"),
        "master",
      ]);
      expect(await resolveBranch(fx.root, "feat-y")).toBe("feat/y");
    } finally {
      teardown(fx);
    }
  });
});

describe("ledgerDir decoupling", () => {
  test("loadConfig resolves ledger_dir against repoRoot; writes land there, not in treeDir", async () => {
    const fx = makeRepo();
    const saved: Record<string, string | undefined> = {
      REPO_ROOT: process.env.REPO_ROOT,
      TREE_DIR: process.env.TREE_DIR,
      GIWT_LEDGER_DIR: process.env.GIWT_LEDGER_DIR,
    };
    try {
      writeFileSync(join(fx.root, "giwt.toml"), "[paths]\nledger_dir = \".giwt-state\"\n");
      process.env.REPO_ROOT = fx.root;
      delete process.env.TREE_DIR;
      delete process.env.GIWT_LEDGER_DIR;
      const config = await loadConfig();
      expect(config.treeDir).toBe(resolve(fx.root, "tree"));
      const pinnedDir = resolve(fx.root, ".giwt-state");
      expect(config.ledgerDir).toBe(pinnedDir);
      expect(ledgerDirOf(config)).toBe(pinnedDir);
      mkdirSync(pinnedDir, { recursive: true });
      const record = appendLedger(ledgerDirOf(config), "new", ["x"], null, "x");
      expect(record).not.toBeNull();
      expect(readLedger(config.ledgerDir!, 10)).toHaveLength(1);
      expect(readLedger(config.treeDir, 10)).toEqual([]);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      teardown(fx);
    }
  });

  test("a missing ledger dir keeps the historical no-op (no mkdir side effect)", () => {
    const fx = makeRepo();
    try {
      const missing = join(fx.root, "no-ledger-here");
      expect(appendLedger(missing, "new", ["x"], null, "x")).toBeNull();
      expect(existsSync(missing)).toBe(false);
    } finally {
      teardown(fx);
    }
  });
});

describe("placement fallbacks", () => {
  test("resolveBranch falls back to a registered worktree outside both roots", async () => {
    const fx = makeRepo();
    try {
      const elsewhere = join(fx.siblingRoot, "elsewhere");
      mkdirSync(elsewhere, { recursive: true });
      git(fx.root, ["worktree", "add", "-q", "-b", "feat/z", join(elsewhere, "feat-z"), "master"]);
      expect(await resolveBranch(fx.root, "feat-z", join(fx.root, "empty-tree"))).toBe("feat/z");
    } finally {
      teardown(fx);
    }
  });

  test("discovery tolerates a registered worktree whose directory is gone", () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "gone-out"]);
      const wtPath = join(fx.siblingRoot, "gone-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "gone-out"]);
      rmSync(wtPath, { recursive: true, force: true });
      const dirs = discoverWorktreeDirs(fx.config);
      expect(dirs.map((d) => d.path)).toContain(wtPath);
    } finally {
      teardown(fx);
    }
  });
});

describe("scanners see worktrees outside treeDir", () => {
  test("cleanup reaps a stale sibling worktree", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "stale-out"]);
      const wtPath = join(fx.siblingRoot, "stale-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "stale-out"]);
      git(fx.root, ["update-ref", "-d", "refs/heads/stale-out"]);
      capture();
      await cleanup([], fx.config);
      const out = captured();
      expect(out).toContain("Removing stale:");
      expect(out).toContain("branch 'stale-out' deleted");
      expect(out).toContain("Cleanup complete: 1 worktree(s) removed");
      expect(existsSync(wtPath)).toBe(false);
    } finally {
      teardown(fx);
    }
  });

  test("report lists a sibling worktree check report", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "rep-out"]);
      const wtPath = join(fx.siblingRoot, "rep-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "rep-out"]);
      const reportPath = join(wtPath, DEFAULT_SETTINGS.paths.checkReport);
      mkdirSync(dirname(reportPath), { recursive: true });
      writeFileSync(
        reportPath,
        JSON.stringify({
          branch: "rep-out",
          gitHead: "abc1234",
          runId: "run-1",
          mode: "full",
          gates: {},
          passed: true,
          timestamp: "2026-01-01T00:00:00Z",
        }),
      );
      capture();
      await report([], fx.config);
      const out = captured();
      expect(out).toContain("rep-out PASSED");
      expect(out).toContain("rep-out @ abc1234");
    } finally {
      teardown(fx);
    }
  });

  test("abort --dry-run reports a sibling staging orphan located by findStagingDirs", async () => {
    const fx = makeRepo();
    try {
      const stagingPath = join(fx.siblingRoot, ".finalize-feat-999");
      git(fx.root, ["worktree", "add", "-q", "--detach", stagingPath, "HEAD"]);
      expect(findStagingDirs(fx.config)).toEqual([stagingPath]);
      capture();
      await abort(["--dry-run"], fx.config);
      const out = captured();
      expect(out).toContain("Found 1 orphan staging worktree(s)");
      expect(out).toContain(".finalize-feat-999");
      expect(existsSync(stagingPath)).toBe(true);
    } finally {
      teardown(fx);
    }
  });
});
