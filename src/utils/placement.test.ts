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
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { runStatusCommand } from "../backup/orchestrate";
import { readState } from "../backup/state";
import { abort } from "../commands/abort";
import { execute as cleanup } from "../commands/cleanup";
import { commitWt } from "../commands/commit-wt";
import { findStagingDirs } from "../commands/finalize/staging-tree";
import { execute as newBranch } from "../commands/new-branch";
import { placement } from "../commands/placement";
import {
  decideState,
  describeState,
  nextArchivePath,
  placementWarnings,
  type StateInfo,
  stateInfo,
} from "../commands/placement-state";
import { execute as removeWorktree } from "../commands/remove";
import { report } from "../commands/report";
import { execute as signCmd } from "../commands/sign";
import { execute as statusCmd } from "../commands/status";
import { pijulBackend } from "../vcs/pijul";
import { ledgerDirOf, loadConfig, resolveBranch, type WorktreeConfig } from "./config";
import { isolatedGitEnv } from "./git";
import { appendLedger, readLedger } from "./ledger";
import { tryAcquireLedgerLock } from "./ledger-lock";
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

  test("finds clones under GIWT_TREE_DIR (above TREE_DIR/[paths])", async () => {
    const fx = makeRepo();
    const savedGiwt = process.env.GIWT_TREE_DIR;
    const savedTreeDir = process.env.TREE_DIR;
    try {
      const envRoot = join(fx.root, "env-tree");
      const clone = join(envRoot, "feat-env");
      mkdirSync(clone, { recursive: true });
      writeFileSync(
        join(clone, ".giwt-pijul-clone.json"),
        JSON.stringify({ root: fx.root, branch: "feat-env" }),
      );
      process.env.GIWT_TREE_DIR = envRoot;
      process.env.TREE_DIR = join(fx.root, "wrong-tree");
      const workspaces = await pijulBackend.listWorkspaces(fx.root);
      expect(workspaces.map((w) => w.path)).toContain(clone);
      expect(workspaces.map((w) => w.branch)).toContain("feat-env");
    } finally {
      if (savedGiwt === undefined) delete process.env.GIWT_TREE_DIR;
      else process.env.GIWT_TREE_DIR = savedGiwt;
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

describe("placement migrate (P1)", () => {
  function ledgerLine(seq: number): string {
    return JSON.stringify({
      v: 2,
      ts: `2026-01-01T00:00:0${seq}Z`,
      pid: 7,
      agent: "t:7",
      cmd: "new",
      branch: "x",
      msg: `m${seq}`,
      state: "finished",
      seq,
    });
  }

  function seedState(treeDir: string): void {
    writeFileSync(join(treeDir, ".ledger.jsonl"), `${ledgerLine(1)}\n${ledgerLine(2)}\n`);
    writeFileSync(
      join(treeDir, ".backup.jsonl"),
      `${JSON.stringify({ kind: "dump", ts: "2026-01-01T00:00:00Z" })}\n`,
    );
  }

  function markers(dir: string): string[] {
    return existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith(".migrated-")) : [];
  }

  function cleanEnv(): () => void {
    const saved = process.env.GIWT_LEDGER_DIR;
    delete process.env.GIWT_LEDGER_DIR;
    return () => {
      if (saved === undefined) delete process.env.GIWT_LEDGER_DIR;
      else process.env.GIWT_LEDGER_DIR = saved;
    };
  }

  test("dry-run reports sources/targets/seqs and writes nothing", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      capture();
      await placement(["migrate", "--ledger-dir", target], fx.config);
      const out = captured();
      expect(process.exitCode ?? 0).toBe(0);
      expect(out).toContain(`ledgerDir (source): ${fx.treeDir}`);
      expect(out).toContain(`ledgerDir (target): ${target}`);
      expect(out).toContain(".ledger.jsonl: exists lines=2 tailSeq=2");
      expect(out).toContain("would copy .ledger.jsonl");
      expect(out).toContain("worktree move deferred:");
      expect(existsSync(target)).toBe(false);
      expect(markers(fx.treeDir)).toEqual([]);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("apply copies ledger+backup, verifies tail seq, writes marker; second apply no-ops", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("verified: .ledger.jsonl");
      const sourceLedger = readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8");
      expect(readFileSync(join(target, ".ledger.jsonl"), "utf8")).toBe(sourceLedger);
      expect(existsSync(join(target, ".backup.jsonl"))).toBe(true);
      expect(readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8")).toBe(sourceLedger);
      const found = markers(fx.treeDir);
      expect(found).toHaveLength(1);
      expect(readFileSync(join(fx.treeDir, found[0]!), "utf8")).toContain(`target=${target}`);
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("nothing to copy");
      expect(markers(fx.treeDir)).toHaveLength(1);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("apply refuses to clobber a newer target (no marker, exit 1)", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      mkdirSync(target, { recursive: true });
      const newer = `${ledgerLine(1)}\n${ledgerLine(2)}\n${ledgerLine(9)}\n`;
      writeFileSync(join(target, ".ledger.jsonl"), newer);
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("refusing to clobber newer target .ledger.jsonl");
      expect(readFileSync(join(target, ".ledger.jsonl"), "utf8")).toBe(newer);
      expect(markers(fx.treeDir)).toEqual([]);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("dual-read merges legacy ledger deduped and sorted", () => {
    const fx = makeRepo();
    try {
      const primary = join(fx.root, "primary-ledger");
      mkdirSync(primary, { recursive: true });
      const seq3 = ledgerLine(3);
      writeFileSync(join(primary, ".ledger.jsonl"), `${ledgerLine(1)}\n${seq3}\n`);
      writeFileSync(join(fx.treeDir, ".ledger.jsonl"), `${ledgerLine(2)}\n${seq3}\n{corrupt\n`);
      const records = readLedger(primary, 10, fx.treeDir);
      expect(records.map((r) => r.seq)).toEqual([1, 2, 3]);
    } finally {
      teardown(fx);
    }
  });

  test("dry-run warns when treeDir is outside repoRoot", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      capture();
      await placement(["migrate"], config);
      const out = captured();
      expect(out).toContain(`warning: treeDir ${fx.siblingRoot} is outside repoRoot ${fx.root}`);
      expect(out).toContain(`will miss worktrees under ${fx.siblingRoot}`);
      expect(out).toContain("include it in backup scope");
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("already-migrated (target==source) is a no-op in dry-run and apply", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const before = readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8");
      capture();
      await placement(["migrate"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already migrated");
      capture();
      await placement(["migrate", "--apply"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already migrated");
      expect(markers(fx.treeDir)).toEqual([]);
      expect(readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8")).toBe(before);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("usage errors exit 1 naming usage (bad subcommand, unknown flag, missing --ledger-dir value)", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      capture();
      await placement(["bogus"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("unknown subcommand 'bogus'");
      expect(captured()).toContain("usage: giwt placement migrate");
      process.exitCode = 0;
      capture();
      await placement(["migrate", "--nope"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("unknown flag '--nope'");
      process.exitCode = 0;
      capture();
      await placement(["migrate", "--ledger-dir"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("--ledger-dir requires a path");
      process.exitCode = 0;
      capture();
      await placement([], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("unknown subcommand ''");
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("--ledger-dir= form and env/config/settings resolution pick the target", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const eqTarget = join(fx.root, "eq-ledger");
      capture();
      await placement(["migrate", `--ledger-dir=${eqTarget}`], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain(`ledgerDir (target): ${eqTarget}`);
      const envTarget = join(fx.root, "env-ledger");
      process.env.GIWT_LEDGER_DIR = envTarget;
      capture();
      await placement(["migrate"], fx.config);
      expect(captured()).toContain(`ledgerDir (target): ${envTarget}`);
      delete process.env.GIWT_LEDGER_DIR;
      const pinned = { ...fx.config, ledgerDir: join(fx.root, "pinned-ledger") };
      capture();
      await placement(["migrate"], pinned);
      expect(captured()).toContain(`ledgerDir (target): ${join(fx.root, "pinned-ledger")}`);
      const settingsConfig = {
        ...fx.config,
        settings: {
          ...DEFAULT_SETTINGS,
          paths: { ...DEFAULT_SETTINGS.paths, ledgerDir: ".giwt-state" },
        },
      };
      capture();
      await placement(["migrate"], settingsConfig);
      expect(captured()).toContain(`ledgerDir (target): ${join(fx.root, ".giwt-state")}`);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("apply fails loudly when the ledger lock is busy (no copy, no marker)", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      seedState(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      const release = tryAcquireLedgerLock(fx.treeDir);
      expect(release).not.toBeNull();
      try {
        capture();
        await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("ledger lock busy");
        expect(existsSync(target)).toBe(false);
        expect(markers(fx.treeDir)).toEqual([]);
      } finally {
        release?.();
      }
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("dry-run buckets worktrees as main/legacy-tree/treeDir/elsewhere", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    const elsewhereRoot = join(dirname(fx.root), `${basename(fx.root)}-elsewhere`);
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      git(fx.root, ["branch", "feat-legacy"]);
      git(fx.root, ["branch", "feat-configured"]);
      git(fx.root, ["branch", "feat-elsewhere"]);
      const legacyPath = join(fx.treeDir, "feat-legacy");
      const configuredPath = join(fx.siblingRoot, "feat-configured");
      const elsewherePath = join(elsewhereRoot, "feat-elsewhere");
      mkdirSync(elsewhereRoot, { recursive: true });
      git(fx.root, ["worktree", "add", "-q", legacyPath, "feat-legacy"]);
      git(fx.root, ["worktree", "add", "-q", configuredPath, "feat-configured"]);
      git(fx.root, ["worktree", "add", "-q", elsewherePath, "feat-elsewhere"]);
      capture();
      await placement(["migrate"], config);
      const out = captured();
      expect(process.exitCode ?? 0).toBe(0);
      expect(out).toContain("[main]");
      expect(out).toContain(`[legacy-tree] feat-legacy ${legacyPath}`);
      expect(out).toContain(`[treeDir] feat-configured ${configuredPath}`);
      expect(out).toContain(`[elsewhere] feat-elsewhere ${elsewherePath}`);
      expect(out).toContain(
        `worktree move deferred: giwt git worktree move ${legacyPath} ${
          join(fx.siblingRoot, "feat-legacy")
        } per tree, then repair`,
      );
    } finally {
      restore();
      rmSync(elsewhereRoot, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("dry-run still reports when porcelain fails (non-git repoRoot)", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    const notRepo = join(dirname(fx.root), `${basename(fx.root)}-notrepo`);
    try {
      mkdirSync(notRepo, { recursive: true });
      const config = { ...fx.config, repoRoot: notRepo };
      capture();
      await placement(["migrate"], config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("placement migrate report");
      expect(captured()).toContain("worktrees:");
    } finally {
      restore();
      rmSync(notRepo, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("state helpers: corrupt/missing/unreadable state, decide branches, describe", () => {
    const fx = makeRepo();
    try {
      expect(stateInfo(fx.treeDir, ".ledger.jsonl")).toEqual({
        exists: false,
        lines: 0,
        tailSeq: null,
        comparable: -1,
      });
      writeFileSync(join(fx.treeDir, ".ledger.jsonl"), `${ledgerLine(4)}\n{corrupt\n`);
      expect(stateInfo(fx.treeDir, ".ledger.jsonl").tailSeq).toBe(4);
      const unreadable = join(fx.root, "unreadable");
      mkdirSync(join(unreadable, ".ledger.jsonl"), { recursive: true });
      expect(stateInfo(unreadable, ".ledger.jsonl")).toEqual({
        exists: true,
        lines: 0,
        tailSeq: null,
        comparable: -1,
      });
      const info = (comparable: number): StateInfo => ({
        exists: true,
        lines: comparable,
        tailSeq: comparable,
        comparable,
      });
      const missing: StateInfo = { exists: false, lines: 0, tailSeq: null, comparable: -1 };
      expect(decideState(missing, info(1))).toBe("skip");
      expect(decideState(info(2), missing)).toBe("copy");
      expect(decideState(info(2), info(3))).toBe("refuse");
      expect(decideState(info(2), info(2))).toBe("skip");
      expect(decideState(info(3), info(2))).toBe("copy");
      expect(describeState(".ledger.jsonl", missing)).toBe(".ledger.jsonl: missing");
      expect(describeState(".backup.jsonl", info(2))).toBe(
        ".backup.jsonl: exists lines=2 tailSeq=2",
      );
      expect(
        describeState(".backup.jsonl", { exists: true, lines: 2, tailSeq: null, comparable: 2 }),
      )
        .toBe(".backup.jsonl: exists lines=2 tailSeq=n/a");
    } finally {
      teardown(fx);
    }
  });

  test("apply surfaces atomic-write failures (ENOSPC) and releases the lock", async () => {
    const fx = makeRepo();
    const restore = cleanEnv();
    try {
      if (existsSync("/dev/full")) {
        seedState(fx.treeDir);
        const target = join(fx.root, "migrated-ledger");
        mkdirSync(target, { recursive: true });
        const tmpLink = join(target, `.ledger.jsonl.tmp-${process.pid}`);
        symlinkSync("/dev/full", tmpLink);
        capture();
        await expect(placement(["migrate", "--apply", "--ledger-dir", target], fx.config)).rejects
          .toThrow();
        expect(existsSync(tmpLink)).toBe(false);
        expect(markers(fx.treeDir)).toEqual([]);
        const rel = tryAcquireLedgerLock(fx.treeDir);
        expect(rel).not.toBeNull();
        rel?.();
      }
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("placementWarnings: ancestor-walk for missing treeDir and EXDEV push", () => {
    const fx = makeRepo();
    try {
      expect(placementWarnings({ ...fx.config, treeDir: join(fx.root, "nope", "deep") })).toEqual(
        [],
      );
      const shm = "/dev/shm";
      if (existsSync(shm) && statSync(shm).dev !== statSync(fx.root).dev) {
        const warnings = placementWarnings({ ...fx.config, treeDir: shm });
        expect(warnings.some((w) => w.includes("include it in backup scope"))).toBe(true);
        expect(warnings.some((w) => w.includes("EXDEV staging risk"))).toBe(true);
      }
    } finally {
      teardown(fx);
    }
  });
});

describe("placement repair (P2)", () => {
  test("symlinked .git: dry-run reports without writing; apply repair+normalize restores rev-parse", async () => {
    const fx = makeRepo();
    const restore = () => {
      delete process.env.GIWT_LEDGER_DIR;
    };
    delete process.env.GIWT_LEDGER_DIR;
    try {
      git(fx.root, ["branch", "feat-repair"]);
      const wtPath = join(fx.treeDir, "feat-repair");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-repair"]);
      const dotGit = join(wtPath, ".git");
      const admin = readFileSync(dotGit, "utf8").trim().replace(/^gitdir:\s*/, "");
      rmSync(dotGit);
      symlinkSync(admin, dotGit);
      expect(lstatSync(dotGit).isSymbolicLink()).toBe(true);
      capture();
      await placement(["repair", "--dry-run"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain(wtPath);
      expect(captured()).toContain("symlink");
      expect(captured()).toContain("git worktree repair");
      expect(lstatSync(dotGit).isSymbolicLink()).toBe(true);
      capture();
      await placement(["repair"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("normalized: 1");
      expect(lstatSync(dotGit).isFile()).toBe(true);
      expect(git(wtPath, ["rev-parse", "--git-dir"])).toContain("feat-repair");
      expect(git(wtPath, ["rev-parse", "--show-toplevel"])).toBe(wtPath);
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("unknown repair flag exits 1 with repair usage", async () => {
    const fx = makeRepo();
    const restore = () => {
      delete process.env.GIWT_LEDGER_DIR;
    };
    delete process.env.GIWT_LEDGER_DIR;
    try {
      capture();
      await placement(["repair", "--nope"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("unknown flag --nope");
      expect(captured()).toContain("usage: giwt placement repair");
    } finally {
      restore();
      teardown(fx);
    }
  });

  test("dry-run describes missing, stale and malformed .git pointers; bad repoRoot errors", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-desc"]);
      const wtPath = join(fx.treeDir, "feat-desc");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-desc"]);
      const dotGit = join(wtPath, ".git");
      rmSync(dotGit);
      capture();
      await placement(["repair", "--dry-run"], fx.config);
      expect(captured()).toContain("missing");
      writeFileSync(dotGit, "gitdir: /nonexistent/admin\n");
      capture();
      await placement(["repair", "--dry-run"], fx.config);
      expect(captured()).toContain("regular-file stale");
      writeFileSync(dotGit, "junk\n");
      capture();
      await placement(["repair", "--dry-run"], fx.config);
      expect(captured()).toContain("malformed");
      capture();
      await placement(["repair"], { ...fx.config, repoRoot: join(fx.root, "nope") });
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("placement repair:");
    } finally {
      teardown(fx);
    }
  });

  test("apply repair fails when a worktree .git is a directory: exit 1", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-dirgit"]);
      const wtPath = join(fx.treeDir, "feat-dirgit");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-dirgit"]);
      rmSync(join(wtPath, ".git"));
      mkdirSync(join(wtPath, ".git"));
      capture();
      await placement(["repair"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("git worktree repair failed");
    } finally {
      teardown(fx);
    }
  });
});

describe("placement move (P3)", () => {
  // oxlint-disable-next-line giwt-style/options-object-params -- test fixture helper
  function addWt(fx: Fixture, branch: string, at: string): string {
    git(fx.root, ["branch", branch]);
    git(fx.root, ["worktree", "add", "-q", at, branch]);
    return at;
  }

  test("happy path: legacy tree/ worktree moves to sibling treeDir, registration repaired", async () => {
    const fx = makeRepo();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      const src = addWt(fx, "feat-move", join(fx.treeDir, "feat-move"));
      const dst = join(fx.siblingRoot, "feat-move");
      capture();
      await placement(["move", "feat-move"], config);
      const out = captured();
      expect(process.exitCode ?? 0).toBe(0);
      expect(out).toContain(`old path: ${src}`);
      expect(out).toContain(`new path: ${dst}`);
      expect(out).toContain("close editors/agent sessions");
      expect(out).toContain("stale path");
      expect(out).toContain(`placement move feat-move -> ${dst}`);
      expect(existsSync(src)).toBe(false);
      expect(existsSync(dst)).toBe(true);
      const porcelain = git(fx.root, ["worktree", "list", "--porcelain"]);
      expect(porcelain).toContain(`worktree ${dst}`);
      expect(porcelain).toContain("branch refs/heads/feat-move");
      expect(lstatSync(join(dst, ".git")).isFile()).toBe(true);
      expect(git(dst, ["rev-parse", "--show-toplevel"])).toBe(dst);
    } finally {
      teardown(fx);
    }
  });

  test("--to explicit nested missing parent is created; dirty advisory counts entries", async () => {
    const fx = makeRepo();
    try {
      const src = addWt(fx, "feat-toto", join(fx.treeDir, "feat-toto"));
      writeFileSync(join(src, "dirty.txt"), "x\n");
      const dst = join(fx.root, "deep", "nested", "moved");
      capture();
      await placement(["move", "feat-toto", "--to", dst], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("dirty worktree: 1 uncommitted entry");
      expect(existsSync(src)).toBe(false);
      expect(existsSync(join(dst, "dirty.txt"))).toBe(true);
      expect(git(dst, ["rev-parse", "--show-toplevel"])).toBe(dst);
    } finally {
      teardown(fx);
    }
  });

  test("usage errors exit 1 naming move usage", async () => {
    const fx = makeRepo();
    try {
      for (
        const args of [["move"], ["move", "x", "--nope"], ["move", "x", "--to"], ["move", "a", "b"]]
      ) {
        capture();
        await placement(args, fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("usage: giwt placement move <branch> [--to <dir>]");
        process.exitCode = 0;
      }
    } finally {
      teardown(fx);
    }
  });

  test("refusals: unknown branch, main worktree, locked, existing target, current checkout", async () => {
    const fx = makeRepo();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      capture();
      await placement(["move", "no-such-branch"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("no-such-branch");
      process.exitCode = 0;

      capture();
      await placement(["move", "master"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("cannot move the main worktree");
      process.exitCode = 0;

      const src = addWt(fx, "feat-locked", join(fx.treeDir, "feat-locked"));
      git(fx.root, ["worktree", "lock", "--reason", "agent busy", src]);
      capture();
      await placement(["move", "feat-locked"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("locked");
      expect(captured()).toContain("agent busy");
      expect(existsSync(src)).toBe(true);
      git(fx.root, ["worktree", "unlock", src]);
      process.exitCode = 0;

      mkdirSync(join(fx.siblingRoot, "feat-locked"), { recursive: true });
      capture();
      await placement(["move", "feat-locked"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("target already exists");
      expect(existsSync(src)).toBe(true);
      rmSync(join(fx.siblingRoot, "feat-locked"), { recursive: true, force: true });
      process.exitCode = 0;

      capture();
      await placement(["move", "feat-locked"], { ...config, worktreeRoot: src });
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("run from repoRoot/another tree");
      expect(existsSync(src)).toBe(true);
    } finally {
      teardown(fx);
    }
  });

  test("already-at-target is a no-op exit 0", async () => {
    const fx = makeRepo();
    try {
      const src = addWt(fx, "feat-here", join(fx.treeDir, "feat-here"));
      capture();
      await placement(["move", "feat-here"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already at");
      expect(existsSync(src)).toBe(true);
    } finally {
      teardown(fx);
    }
  });

  test("EXDEV path via /dev/shm when it is a different device (else skipped)", async () => {
    const fx = makeRepo();
    const shmDst = join("/dev/shm", `${basename(fx.root)}-moved`);
    try {
      if (existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(fx.root).dev) {
        const src = addWt(fx, "feat-shm", join(fx.treeDir, "feat-shm"));
        const config = { ...fx.config, treeDir: dirname(shmDst) };
        capture();
        await placement(["move", "feat-shm", "--to", shmDst], config);
        expect(process.exitCode ?? 0).toBe(0);
        expect(existsSync(src)).toBe(false);
        expect(existsSync(join(shmDst, ".git"))).toBe(true);
        expect(git(shmDst, ["rev-parse", "--show-toplevel"])).toBe(shmDst);
      }
    } finally {
      rmSync(shmDst, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("usage branches: --to= empty, --to without branch; --to=<path> happy form", async () => {
    const fx = makeRepo();
    try {
      for (const args of [["move", "x", "--to="], ["move", "--to", "/tmp/nowhere"]]) {
        capture();
        await placement(args, fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("usage: giwt placement move <branch> [--to <dir>]");
        process.exitCode = 0;
      }
      const src = addWt(fx, "feat-eq", join(fx.treeDir, "feat-eq"));
      const dst = join(fx.siblingRoot, "feat-eq");
      capture();
      await placement(["move", "feat-eq", `--to=${dst}`], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(existsSync(src)).toBe(false);
      expect(existsSync(join(dst, ".git"))).toBe(true);
    } finally {
      teardown(fx);
    }
  });

  test("EXDEV staging pre-exists: refuse, staging and source untouched", async () => {
    const fx = makeRepo();
    const shmDst = join("/dev/shm", `${basename(fx.root)}-prestage`);
    const staging = `${shmDst}.staging-${process.pid}`;
    try {
      if (existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(fx.root).dev) {
        const src = addWt(fx, "feat-prestage", join(fx.treeDir, "feat-prestage"));
        mkdirSync(staging, { recursive: true });
        writeFileSync(join(staging, "keep.txt"), "keep\n");
        capture();
        await placement(["move", "feat-prestage", "--to", shmDst], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("staging path already exists");
        expect(readFileSync(join(staging, "keep.txt"), "utf8")).toBe("keep\n");
        expect(existsSync(src)).toBe(true);
        expect(existsSync(shmDst)).toBe(false);
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
      rmSync(shmDst, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("EXDEV cp -a failure (unreadable file): staging cleaned, source intact", async () => {
    const fx = makeRepo();
    const shmDst = join("/dev/shm", `${basename(fx.root)}-cpfail`);
    const staging = `${shmDst}.staging-${process.pid}`;
    const secret = join(fx.treeDir, "feat-cpfail", "secret.txt");
    try {
      if (existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(fx.root).dev) {
        const src = addWt(fx, "feat-cpfail", join(fx.treeDir, "feat-cpfail"));
        writeFileSync(secret, "secret\n");
        chmodSync(secret, 0o000);
        capture();
        await placement(["move", "feat-cpfail", "--to", shmDst], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("cp -a failed");
        expect(existsSync(staging)).toBe(false);
        expect(existsSync(shmDst)).toBe(false);
        expect(existsSync(src)).toBe(true);
      }
    } finally {
      try {
        chmodSync(secret, 0o644);
      } catch { /* secret may not exist when guard skipped */ }
      rmSync(staging, { recursive: true, force: true });
      rmSync(shmDst, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("EXDEV source-remove failure (read-only source parent): dst complete, exit 1", async () => {
    const fx = makeRepo();
    const shmDst = join("/dev/shm", `${basename(fx.root)}-rmfail`);
    try {
      if (existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(fx.root).dev) {
        const src = addWt(fx, "feat-rmfail", join(fx.treeDir, "feat-rmfail"));
        chmodSync(fx.treeDir, 0o555);
        capture();
        await placement(["move", "feat-rmfail", "--to", shmDst], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("remove it manually");
        expect(existsSync(join(shmDst, ".git"))).toBe(true);
        expect(existsSync(src)).toBe(true);
      }
    } finally {
      chmodSync(fx.treeDir, 0o755);
      rmSync(shmDst, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("non-EXDEV rename failure (read-only target parent, same device): exit 1, source intact", async () => {
    const fx = makeRepo();
    const roDir = join(fx.root, "ro-target");
    try {
      const src = addWt(fx, "feat-ro", join(fx.treeDir, "feat-ro"));
      mkdirSync(roDir, { recursive: true });
      chmodSync(roDir, 0o555);
      capture();
      await placement(["move", "feat-ro", "--to", join(roDir, "moved")], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("rename");
      expect(captured()).toContain("failed");
      expect(existsSync(src)).toBe(true);
      expect(existsSync(join(roDir, "moved"))).toBe(false);
    } finally {
      chmodSync(roDir, 0o755);
      teardown(fx);
    }
  });

  test("bad repoRoot: getWorktrees failure exits 1 naming placement move", async () => {
    const fx = makeRepo();
    try {
      capture();
      await placement(["move", "feat-x"], { ...fx.config, repoRoot: join(fx.root, "nope") });
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("placement move:");
    } finally {
      teardown(fx);
    }
  });

  test("EXDEV staged copy missing .git (dangling .git symlink): staging cleaned, source untouched", async () => {
    const fx = makeRepo();
    const shmDst = join("/dev/shm", `${basename(fx.root)}-nogit`);
    const staging = `${shmDst}.staging-${process.pid}`;
    try {
      if (existsSync("/dev/shm") && statSync("/dev/shm").dev !== statSync(fx.root).dev) {
        const src = addWt(fx, "feat-nogit", join(fx.treeDir, "feat-nogit"));
        rmSync(join(src, ".git"));
        symlinkSync("/nonexistent/admin", join(src, ".git"));
        capture();
        await placement(["move", "feat-nogit", "--to", shmDst], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("staged copy missing .git");
        expect(existsSync(staging)).toBe(false);
        expect(existsSync(shmDst)).toBe(false);
        expect(lstatSync(join(src, ".git")).isSymbolicLink()).toBe(true);
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
      rmSync(shmDst, { recursive: true, force: true });
      teardown(fx);
    }
  });

  test("targeted repair fails (malformed .git file): moved tree reported, remedy named", async () => {
    const fx = makeRepo();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      const src = addWt(fx, "feat-badgit", join(fx.treeDir, "feat-badgit"));
      const dst = join(fx.siblingRoot, "feat-badgit");
      writeFileSync(join(src, ".git"), "junk\n");
      capture();
      await placement(["move", "feat-badgit"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("repair failed");
      expect(captured()).toContain("remedy: giwt placement repair");
      expect(existsSync(dst)).toBe(true);
      expect(existsSync(src)).toBe(false);
    } finally {
      teardown(fx);
    }
  });

  test("post-move generic repair fails (broken sibling .git): moved but remedy named", async () => {
    const fx = makeRepo();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      const src = addWt(fx, "feat-ok", join(fx.treeDir, "feat-ok"));
      const broken = addWt(fx, "feat-broken", join(fx.treeDir, "feat-broken"));
      rmSync(join(broken, ".git"));
      mkdirSync(join(broken, ".git"));
      const dst = join(fx.siblingRoot, "feat-ok");
      capture();
      await placement(["move", "feat-ok"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain(`moved to ${dst} but repair failed`);
      expect(captured()).toContain("remedy: giwt placement repair");
      expect(existsSync(join(dst, ".git"))).toBe(true);
      expect(existsSync(src)).toBe(false);
    } finally {
      teardown(fx);
    }
  });

  test("verify fails when git canonicalizes a symlinked target parent", async () => {
    const fx = makeRepo();
    try {
      const src = addWt(fx, "feat-symlink", join(fx.treeDir, "feat-symlink"));
      const real = join(fx.siblingRoot, "real");
      mkdirSync(real, { recursive: true });
      const link = join(fx.siblingRoot, "link");
      symlinkSync(real, link);
      const dst = join(link, "feat-symlink");
      capture();
      await placement(["move", "feat-symlink", "--to", dst], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("registration stale");
      expect(captured()).toContain("remedy: giwt placement repair");
      expect(existsSync(join(real, "feat-symlink", ".git"))).toBe(true);
      expect(existsSync(src)).toBe(false);
    } finally {
      teardown(fx);
    }
  });

  test("locked without reason: refused with bare lock wording", async () => {
    const fx = makeRepo();
    try {
      const config = { ...fx.config, treeDir: fx.siblingRoot };
      const src = addWt(fx, "feat-barelock", join(fx.treeDir, "feat-barelock"));
      git(fx.root, ["worktree", "lock", src]);
      capture();
      await placement(["move", "feat-barelock"], config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("is locked — refusing");
      expect(existsSync(src)).toBe(true);
      git(fx.root, ["worktree", "unlock", src]);
    } finally {
      teardown(fx);
    }
  });
});

describe("placement migrate archival (P3)", () => {
  function seedLedger(treeDir: string): string {
    const line = (seq: number) =>
      JSON.stringify({
        v: 2,
        ts: `2026-01-01T00:00:0${seq}Z`,
        pid: 7,
        agent: "t:7",
        cmd: "new",
        branch: "x",
        msg: `m${seq}`,
        state: "finished",
        seq,
      });
    const body = `${line(1)}\n${line(2)}\n`;
    writeFileSync(join(treeDir, ".ledger.jsonl"), body);
    writeFileSync(join(treeDir, ".backup.jsonl"), `${JSON.stringify({ kind: "dump" })}\n`);
    return body;
  }

  test("dry-run mentions archive line and writes nothing", async () => {
    const fx = makeRepo();
    const saved = process.env.GIWT_LEDGER_DIR;
    delete process.env.GIWT_LEDGER_DIR;
    try {
      seedLedger(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      capture();
      await placement(["migrate", "--ledger-dir", target], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain(`archive: ${join(target, "archive")}`);
      expect(captured()).toContain("-legacy-ledger.jsonl");
      expect(existsSync(join(target, "archive"))).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.GIWT_LEDGER_DIR;
      else process.env.GIWT_LEDGER_DIR = saved;
      teardown(fx);
    }
  });

  test("apply archives source ledger bytes once; second apply adds no second archive", async () => {
    const fx = makeRepo();
    const saved = process.env.GIWT_LEDGER_DIR;
    delete process.env.GIWT_LEDGER_DIR;
    try {
      const body = seedLedger(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("archive:");
      const archiveDir = join(target, "archive");
      const files = readdirSync(archiveDir);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/^\d{4}-\d{2}-\d{2}-legacy-ledger\.jsonl$/);
      expect(readFileSync(join(archiveDir, files[0]!), "utf8")).toBe(body);
      expect(readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8")).toBe(body);
      // -2 suffix when the dated name is taken
      expect(nextArchivePath(target, files[0]!.slice(0, 10))).toContain("-2.jsonl");
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(readdirSync(archiveDir)).toHaveLength(1);
    } finally {
      if (saved === undefined) delete process.env.GIWT_LEDGER_DIR;
      else process.env.GIWT_LEDGER_DIR = saved;
      teardown(fx);
    }
  });

  test("apply archive failure (archive path is a file): exit 1, no marker, source intact", async () => {
    const fx = makeRepo();
    const saved = process.env.GIWT_LEDGER_DIR;
    delete process.env.GIWT_LEDGER_DIR;
    try {
      const body = seedLedger(fx.treeDir);
      const target = join(fx.root, "migrated-ledger");
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "archive"), "not a dir\n");
      capture();
      await placement(["migrate", "--apply", "--ledger-dir", target], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("placement migrate: archive failed:");
      const markers = readdirSync(fx.treeDir).filter((n) => n.startsWith(".migrated-"));
      expect(markers).toEqual([]);
      expect(readFileSync(join(fx.treeDir, ".ledger.jsonl"), "utf8")).toBe(body);
    } finally {
      if (saved === undefined) delete process.env.GIWT_LEDGER_DIR;
      else process.env.GIWT_LEDGER_DIR = saved;
      teardown(fx);
    }
  });
});

describe("placement remove (P4)", () => {
  test("remove by branch resolves a sibling-placed worktree via porcelain", async () => {
    const fx = makeRepo();
    try {
      git(fx.root, ["branch", "feat-sib"]);
      const sibPath = join(fx.siblingRoot, "feat-sib");
      git(fx.root, ["worktree", "add", "-q", sibPath, "feat-sib"]);
      capture();
      await removeWorktree(["feat-sib"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(existsSync(sibPath)).toBe(false);
    } finally {
      teardown(fx);
    }
  });
});
