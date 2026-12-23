// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
/**
 * P0 placement: worktrees living outside the configured treeDir (sibling
 * root via [paths] tree) must still resolve by directory name, be seen by
 * the cleanup/report/abort scanners, and the ledger must follow
 * [paths] ledger_dir when pinned. Real scratch repos (mkdtemp under the
 * repo scratch root) driven by the real git binary.
 */
import { DEFAULT_SETTINGS } from "./settings";
import { abort } from "../commands/abort";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { appendLedger, readLedger } from "./ledger";
import { basename, dirname, join, resolve } from "node:path";
import { commitWt } from "../commands/commit-wt";
import { discoverWorktreeDirs } from "./worktree-discovery";
import { execute as cleanup } from "../commands/cleanup";
import { execute as newBranch } from "../commands/new-branch";
import { execute as signCmd } from "../commands/sign";
import { execute as statusCmd } from "../commands/status";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { findStagingDirs } from "../commands/finalize/staging-tree";
import { isolatedGitEnv } from "./git";
import { ledgerDirOf, loadConfig, resolveBranch, type WorktreeConfig } from "./config";
import { pijulBackend } from "../vcs/pijul";
import { readState } from "../backup/state";
import { report } from "../commands/report";
import { runStatusCommand } from "../backup/orchestrate";
import { scratchRoot } from "./scratch-tmp";
import { setOutputFormat } from "./output";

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

describe("backup state follows ledgerDir", () => {
  test("status alert beacon lands in pinned ledgerDir, not worktreeRoot or treeDir", () => {
    const fx = makeRepo();
    try {
      const pinned = join(fx.root, ".giwt-state");
      const config: WorktreeConfig = { ...fx.config, ledgerDir: pinned };
      capture();
      const exit = runStatusCommand(config, {
        staleness: "1s",
        strict: false,
        annex: false,
        now: Date.now(),
      });
      expect(exit).toBe(0);
      // appendState creates the pinned dir on demand (pristine-repo case).
      expect(readState(pinned).some((e) => e.kind === "alert")).toBe(true);
      expect(readState(fx.root)).toEqual([]);
      expect(readState(fx.treeDir)).toEqual([]);
    } finally {
      teardown(fx);
    }
  });

  test("explicit ledgerDir under treeDir receives the beacon", () => {
    const fx = makeRepo();
    try {
      const pinned = join(fx.treeDir, "state");
      const config: WorktreeConfig = { ...fx.config, ledgerDir: pinned };
      capture();
      runStatusCommand(config, {
        staleness: "1s",
        strict: false,
        annex: false,
        now: Date.now(),
      });
      expect(readState(pinned).some((e) => e.kind === "alert")).toBe(true);
    } finally {
      teardown(fx);
    }
  });
});

describe("pijul workspace probe honours [paths] tree", () => {
  test("finds clones under the configured tree dir and the legacy tree fallback", async () => {
    const fx = makeRepo();
    const savedTreeDir = process.env.TREE_DIR;
    try {
      delete process.env.TREE_DIR;
      writeFileSync(
        join(fx.root, "giwt.toml"),
        `[paths]\ntree = "../${basename(fx.siblingRoot)}"\n`,
      );
      const configuredClone = join(fx.siblingRoot, "feat-out");
      mkdirSync(configuredClone, { recursive: true });
      writeFileSync(
        join(configuredClone, ".giwt-pijul-clone.json"),
        JSON.stringify({ root: fx.root, branch: "feat-out" }),
      );
      const legacyClone = join(fx.treeDir, "feat-legacy");
      mkdirSync(legacyClone, { recursive: true });
      writeFileSync(
        join(legacyClone, ".giwt-pijul-clone.json"),
        JSON.stringify({ root: fx.root, branch: "feat-legacy" }),
      );
      const workspaces = await pijulBackend.listWorkspaces(fx.root);
      expect(workspaces.map((w) => w.path).sort()).toEqual(
        [configuredClone, legacyClone].sort(),
      );
      expect(workspaces.map((w) => w.branch).sort()).toEqual(["feat-legacy", "feat-out"]);
    } finally {
      if (savedTreeDir === undefined) delete process.env.TREE_DIR;
      else process.env.TREE_DIR = savedTreeDir;
      teardown(fx);
    }
  });
});

describe("treeDir-only consumers find sibling-placed worktrees", () => {
  test("status displays the sibling worktree path", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-out"]);
      const wtPath = join(fx.siblingRoot, "feat-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-out"]);
      capture();
      await statusCmd(["feat-out"], fx.config);
      expect(captured()).toContain(`Worktree: ${wtPath}`);
    } finally {
      teardown(fx);
    }
  });

  test("sign resolves the sibling worktree (no-key warn, not not-found)", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-out"]);
      const wtPath = join(fx.siblingRoot, "feat-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-out"]);
      capture();
      await signCmd(["feat-out"], fx.config);
      const out = captured();
      expect(out).toContain("AGENT_GPG_KEY_ID not set");
      expect(out).not.toContain("no worktree found");
    } finally {
      teardown(fx);
    }
  });

  test("commit-wt resolves the sibling worktree (staged-check error, not not-found)", async () => {
    const fx = makeRepo();
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {
        throw new Error("process.exit");
      }) as never,
    );
    try {
      git(fx.root, ["branch", "feat-out"]);
      const wtPath = join(fx.siblingRoot, "feat-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-out"]);
      capture();
      await commitWt(["feat-out", "-m", "feat(out): seed"], fx.config).catch((e: unknown) => {
        expect(e).toBeInstanceOf(Error);
      });
      const out = captured();
      expect(out).toContain("no staged changes in worktree");
      expect(out).not.toContain("worktree not found");
    } finally {
      exitSpy.mockRestore();
      teardown(fx);
    }
  });

  test("status with no arg reads the main checkout branch", async () => {
    const fx = makeRepo();
    try {
      capture();
      await statusCmd([], fx.config);
      const out = captured();
      expect(out).toContain("Branch: master");
    } finally {
      teardown(fx);
    }
  });

  test("status for a branch with no worktree omits the Worktree line", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-bare"]);
      capture();
      await statusCmd(["feat-bare"], fx.config);
      const out = captured();
      expect(out).toContain("Branch: feat-bare");
      expect(out).not.toContain("Worktree:");
    } finally {
      teardown(fx);
    }
  });

  test("status rejects an unknown branch", async () => {
    const fx = makeRepo();
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {
        throw new Error("process.exit");
      }) as never,
    );
    try {
      capture();
      await statusCmd(["no-such-branch"], fx.config).catch(() => {});
      expect(captured()).toContain("branch 'no-such-branch' not found");
    } finally {
      exitSpy.mockRestore();
      teardown(fx);
    }
  });

  test("sign without a branch exits with usage", async () => {
    const fx = makeRepo();
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {
        throw new Error("process.exit");
      }) as never,
    );
    try {
      capture();
      await signCmd([], fx.config).catch(() => {});
      expect(captured()).toContain("branch name required");
    } finally {
      exitSpy.mockRestore();
      teardown(fx);
    }
  });

  test("sign rejects an unknown branch and the main checkout root", async () => {
    const fx = makeRepo();
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {
        throw new Error("process.exit");
      }) as never,
    );
    try {
      capture();
      await signCmd(["no-such-branch"], fx.config).catch(() => {});
      expect(captured()).toContain("no worktree found for branch 'no-such-branch'");
      capture();
      await signCmd(["master"], fx.config).catch(() => {});
      expect(captured()).toContain("refusing to configure signing on main repo root");
    } finally {
      exitSpy.mockRestore();
      teardown(fx);
    }
  });

  test("sign under the jj backend delegates and skips without identity", async () => {
    const fx = makeRepo();
    try {
      const config: WorktreeConfig = {
        ...fx.config,
        settings: {
          ...DEFAULT_SETTINGS,
          vcs: { ...DEFAULT_SETTINGS.vcs, backend: "jj" },
        },
      };
      capture();
      await signCmd(["feat-out"], config);
      expect(captured()).toContain("no agent identity configured");
    } finally {
      teardown(fx);
    }
  });

  test("sign configures signing and hooks on a sibling worktree", async () => {
    const fx = makeRepo();
    const savedSkip = process.env.GIWT_SKIP_GPG_PREFLIGHT;
    try {
      process.env.GIWT_SKIP_GPG_PREFLIGHT = "1";
      git(fx.root, ["branch", "feat-out"]);
      const wtPath = join(fx.siblingRoot, "feat-out");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-out"]);
      mkdirSync(join(fx.root, ".githooks"), { recursive: true });
      const config: WorktreeConfig = {
        ...fx.config,
        agentGpgKeyId: "0123456789ABCDEF0123456789ABCDEF01234567",
        agentGpgName: "giwt test",
        agentGpgEmail: "giwt-test@localhost",
      };
      capture();
      await signCmd(["feat-out"], config);
      const out = captured();
      expect(out).toContain("GPG signing enabled");
      expect(out).toContain("hooks configured");
    } finally {
      if (savedSkip === undefined) delete process.env.GIWT_SKIP_GPG_PREFLIGHT;
      else process.env.GIWT_SKIP_GPG_PREFLIGHT = savedSkip;
      teardown(fx);
    }
  });

  // prs creation stays under treeDir; only its exists-skip gained the
  // findWorktree fallback. Driving it needs a gh stub harness (spawn and
  // auth) disproportionate to the one-line guard — covered by typecheck.
  test.todo("prs skips a PR whose worktree exists outside treeDir (gh harness deferred)", () => {});
});

describe("GIWT_TREE_DIR precedence (P1)", () => {
  function saveEnv(keys: string[]): Record<string, string | undefined> {
    const saved: Record<string, string | undefined> = {};
    for (const k of keys) saved[k] = process.env[k];
    return saved;
  }
  function restoreEnv(saved: Record<string, string | undefined>): void {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  test("resolveBranch honors GIWT_TREE_DIR over TREE_DIR over [paths] tree", async () => {
    const fx = makeRepo();
    const saved = saveEnv(["GIWT_TREE_DIR", "TREE_DIR"]);
    try {
      const giwtRoot = join(dirname(fx.root), `${basename(fx.root)}.giwt-tree`);
      const legacyRoot = join(dirname(fx.root), `${basename(fx.root)}.legacy-tree`);
      for (const r of [giwtRoot, legacyRoot]) mkdirSync(r, { recursive: true });
      writeFileSync(
        join(fx.root, "giwt.toml"),
        `[paths]\ntree = "../${basename(fx.siblingRoot)}"\n`,
      );
      git(fx.root, [
        "worktree",
        "add",
        "-q",
        "-b",
        "feat/giwt",
        join(giwtRoot, "feat-env"),
        "master",
      ]);
      git(fx.root, [
        "worktree",
        "add",
        "-q",
        "-b",
        "feat/legacy",
        join(legacyRoot, "feat-env"),
        "master",
      ]);
      git(fx.root, [
        "worktree",
        "add",
        "-q",
        "-b",
        "feat/settings",
        join(fx.siblingRoot, "feat-env"),
        "master",
      ]);
      process.env.GIWT_TREE_DIR = giwtRoot;
      process.env.TREE_DIR = legacyRoot;
      expect(await resolveBranch(fx.root, "feat-env")).toBe("feat/giwt");
      delete process.env.GIWT_TREE_DIR;
      expect(await resolveBranch(fx.root, "feat-env")).toBe("feat/legacy");
      delete process.env.TREE_DIR;
      expect(await resolveBranch(fx.root, "feat-env")).toBe("feat/settings");
    } finally {
      restoreEnv(saved);
      rmSync(join(dirname(fx.root), `${basename(fx.root)}.giwt-tree`), {
        recursive: true,
        force: true,
      });
      rmSync(join(dirname(fx.root), `${basename(fx.root)}.legacy-tree`), {
        recursive: true,
        force: true,
      });
      teardown(fx);
    }
  });

  test("loadConfig honors GIWT_TREE_DIR over TREE_DIR over [paths] tree", async () => {
    const fx = makeRepo();
    const saved = saveEnv(["REPO_ROOT", "GIWT_TREE_DIR", "TREE_DIR", "GIWT_LEDGER_DIR"]);
    try {
      writeFileSync(
        join(fx.root, "giwt.toml"),
        `[paths]\ntree = "../${basename(fx.siblingRoot)}"\n`,
      );
      process.env.REPO_ROOT = fx.root;
      delete process.env.GIWT_LEDGER_DIR;
      process.env.GIWT_TREE_DIR = join(fx.root, "giwt-tree");
      process.env.TREE_DIR = join(fx.root, "legacy-tree");
      expect((await loadConfig()).treeDir).toBe(join(fx.root, "giwt-tree"));
      delete process.env.GIWT_TREE_DIR;
      expect((await loadConfig()).treeDir).toBe(join(fx.root, "legacy-tree"));
      delete process.env.TREE_DIR;
      expect((await loadConfig()).treeDir).toBe(resolve(fx.root, `../${basename(fx.siblingRoot)}`));
    } finally {
      restoreEnv(saved);
      teardown(fx);
    }
  });

  test("new-branch --tree-dir creates under the given root (absolute and relative)", async () => {
    const fx = makeRepo();
    try {
      capture();
      await newBranch(["feat/td", "master", "--tree-dir", fx.siblingRoot], fx.config);
      await newBranch(["feat/td2", "master", "--tree-dir=rel-tree"], fx.config);
      expect(existsSync(join(fx.siblingRoot, "feat-td", ".git"))).toBe(true);
      expect(existsSync(join(fx.treeDir, "feat-td"))).toBe(false);
      expect(existsSync(join(fx.root, "rel-tree", "feat-td2", ".git"))).toBe(true);
    } finally {
      teardown(fx);
    }
  });
});
