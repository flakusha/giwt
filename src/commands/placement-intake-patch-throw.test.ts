// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `placement intake --series` git-failure seams: temp-ref create, scratch
 * worktree add, final-branch register, and the branch-exists pre-check are
 * exercised via an argv-scoped runGit stub in this isolated file (bun
 * hoists mock.module; other suites import the real module in their files).
 * All other git calls delegate to real git.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";

let failOn = "";

function realGit(root: string, args: string[]): { code: number; out: string; err: string; } {
  const r = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

class StubReject extends Error {
  readonly stage = "fsck" as const;
}

mock.module("./placement-intake-verify", () => ({
  IntakeReject: StubReject,
  parseArgs: (args: string[]) => {
    let series: string | undefined;
    let base: string | undefined;
    let principal: string | undefined;
    let machine: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i]!;
      if (a === "--series") series = args[++i];
      else if (a === "--base") base = args[++i];
      else if (a === "--principal") principal = args[++i];
      else if (a === "--machine") machine = args[++i];
      else if (a.startsWith("-") || series !== undefined) return null;
    }
    if (series === undefined) return null;
    return {
      series,
      requireSignature: false,
      ...(base !== undefined && { base }),
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  },
  sanitizePrincipal: (raw: string): string => {
    const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    return cleaned === "" ? "unknown" : cleaned;
  },
  sha256File: async (p: string): Promise<string> =>
    createHash("sha256").update(readFileSync(p)).digest("hex"),
  removeScratch: (p: string): void => rmSync(p, { recursive: true, force: true }),
  runGit: (root: string, args: string[]) => {
    const a1 = args[1] ?? "";
    if (
      failOn === "temp-ref" && args[0] === "update-ref" && a1.startsWith("refs/heads/incoming-tmp/")
    ) {
      return { code: 128, out: "", err: "boom temp ref" };
    }
    if (failOn === "worktree-add" && args[0] === "worktree" && a1 === "add") {
      return { code: 128, out: "", err: "boom wt add" };
    }
    if (
      failOn === "register" && args[0] === "update-ref" && a1.startsWith("refs/heads/incoming/")
    ) {
      return { code: 128, out: "", err: "boom register" };
    }
    if (
      failOn === "branch-exists" && args[0] === "rev-parse"
      && (args[2] ?? "").startsWith("refs/heads/incoming/")
    ) {
      return { code: 0, out: "f".repeat(40), err: "" };
    }
    return realGit(root, args);
  },
  verifyBundle: () => {
    throw new StubReject("unused in patch vector");
  },
  verifySignature: () => ({ status: "absent" }),
}));

import { placement } from "./placement";

afterEach(() => {
  failOn = "";
  process.exitCode = 0;
});

function git(root: string, args: string[]): string {
  const r = realGit(root, args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.err}`);
  return r.out;
}

interface Fixture {
  root: string;
  treeDir: string;
  config: WorktreeConfig;
  baseSha: string;
  cleanup: string[];
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "master", "."]);
  git(dir, ["config", "user.email", "giwt-test@localhost"]);
  git(dir, ["config", "user.name", "giwt test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
}

// oxlint-disable-next-line giwt-style/options-object-params -- test fixture helper, positional quadruple keeps call sites terse
function commitFile(dir: string, name: string, content: string, msg: string): string {
  writeFileSync(join(dir, name), content);
  git(dir, ["add", name]);
  git(dir, ["commit", "-q", "-m", msg]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function makeProject(): Fixture {
  process.env.NO_COLOR = "1";
  setOutputFormat("simple");
  const root = mkdtempSync(join(scratchRoot(), "giwt-patch-throw-proj-"));
  initRepo(root);
  commitFile(root, "a.txt", "a\n", "c1");
  const baseSha = commitFile(root, "b.txt", "b\n", "c2");
  const treeDir = mkdtempSync(join(scratchRoot(), "giwt-patch-throw-tree-"));
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { root, treeDir, config, baseSha, cleanup: [root, treeDir] };
}

function makeSeries(fx: Fixture): string {
  const contrib = mkdtempSync(join(scratchRoot(), "giwt-patch-throw-contrib-"));
  fx.cleanup.push(contrib);
  git(fx.root, ["clone", "-q", fx.root, contrib]);
  git(contrib, ["config", "user.email", "alice@localhost"]);
  git(contrib, ["config", "user.name", "alice"]);
  git(contrib, ["config", "commit.gpgsign", "false"]);
  git(contrib, ["checkout", "-q", "-b", "feature"]);
  commitFile(contrib, "c.txt", "c\n", "c3");
  commitFile(contrib, "a.txt", "a2\n", "c4");
  const series = mkdtempSync(join(scratchRoot(), "giwt-patch-throw-series-"));
  fx.cleanup.push(series);
  git(contrib, ["format-patch", "-o", series, `${fx.baseSha}..HEAD`]);
  return series;
}

function records(fx: Fixture): Record<string, unknown>[] {
  const p = join(fx.treeDir, ".incoming.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function allRefs(root: string): string {
  const r = Bun.spawnSync(["git", "-C", root, "show-ref"], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return r.stdout.toString();
}

function cleanup(fx: Fixture): void {
  for (const d of fx.cleanup) rmSync(d, { recursive: true, force: true });
}

describe("placement intake --series (git failure seams)", () => {
  test("temp-ref create failure rejects recorded, nothing left behind", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      failOn = "temp-ref";
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(recs[0]!.reject_reason as string).toContain("temp ref create failed");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(allRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("scratch worktree add failure rejects recorded, temp ref cleaned", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      failOn = "worktree-add";
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.reject_reason as string).toContain("scratch worktree create failed");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(allRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("final branch register failure rejects recorded, temp ref + scratch cleaned", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      failOn = "register";
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.reject_reason as string).toContain("register incoming branch failed");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(allRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(git(fx.root, ["worktree", "list", "--porcelain"])).not.toContain("giwt-intake-patch-");
    } finally {
      cleanup(fx);
    }
  });

  test("branch exists with different head rejects, temp ref cleaned", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      failOn = "branch-exists";
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.reject_reason as string).toContain("already exists with a different head");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(allRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });
});
