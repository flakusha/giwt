// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt placement intake --series` — patch-series quarantine, audit, am, provenance. */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { placement } from "./placement";
import { auditPatchText, PATCH_SERIES_CAP_BYTES } from "./placement-intake-patch";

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
  const root = mkdtempSync(join(scratchRoot(), "giwt-patch-proj-"));
  initRepo(root);
  commitFile(root, "a.txt", "a\n", "c1");
  const baseSha = commitFile(root, "b.txt", "b\n", "c2");
  const treeDir = mkdtempSync(join(scratchRoot(), "giwt-patch-tree-"));
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { root, treeDir, config, baseSha, cleanup: [root, treeDir] };
}

function makeContributor(fx: Fixture): string {
  const dir = mkdtempSync(join(scratchRoot(), "giwt-patch-contrib-"));
  fx.cleanup.push(dir);
  git(fx.root, ["clone", "-q", fx.root, dir]);
  git(dir, ["config", "user.email", "alice@localhost"]);
  git(dir, ["config", "user.name", "alice"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["checkout", "-q", "-b", "feature"]);
  return dir;
}

/** Two-commit series based on fx.baseSha: add c.txt, then modify a.txt. */
function makeSeries(fx: Fixture): string {
  const contrib = makeContributor(fx);
  commitFile(contrib, "c.txt", "c\n", "c3");
  commitFile(contrib, "a.txt", "a2\n", "c4");
  const series = mkdtempSync(join(scratchRoot(), "giwt-patch-series-"));
  fx.cleanup.push(series);
  git(contrib, ["format-patch", "-o", series, `${fx.baseSha}..HEAD`]);
  return series;
}

function seriesPatches(series: string): string[] {
  return readdirSync(series).filter((n) => n.endsWith(".patch")).sort();
}

function records(fx: Fixture): Record<string, unknown>[] {
  const p = join(fx.treeDir, ".incoming.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function allRefs(root: string): string {
  const proc = Bun.spawnSync(["git", "-C", root, "show-ref"], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return proc.stdout.toString();
}

function incomingWorktrees(fx: Fixture): string[] {
  return readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-"));
}

function cleanup(fx: Fixture): void {
  for (const d of fx.cleanup) rmSync(d, { recursive: true, force: true });
}

describe("placement intake --series", () => {
  test("happy: 2-patch series lands branch+worktree, quarantine, applied_tree, no temp refs", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      const rec = recs[0]!;
      expect(rec.state).toBe("worktree-created");
      expect(rec.reject_reason).toBeNull();
      const source = rec.source as Record<string, unknown>;
      expect(source.kind).toBe("patch-series");
      expect(source.bundle_sha256).toBeNull();
      expect(typeof source.series_sha256).toBe("string");
      expect(source.uri).toContain("series:");
      const refs = rec.refs as Record<string, unknown>;
      const head = refs.head as string;
      const branch = `incoming/alice-${head.slice(0, 7)}`;
      expect(refs.head_ref).toBe(branch);
      expect(refs.base_ref).toBe("master");
      expect(refs.base_sha).toBe(fx.baseSha);
      expect(refs.stale_by).toBe(0);
      const ver = rec.verification as Record<string, unknown>;
      expect(ver.path_audit).toBe("ok");
      expect(ver.bundle_verify).toBe("skipped");
      expect(ver.applied_tree).toBe(git(fx.root, ["rev-parse", `${branch}~0^{tree}`]));
      const wt = join(fx.treeDir, `incoming-alice-${head.slice(0, 7)}`);
      expect(existsSync(join(wt, ".git"))).toBe(true);
      expect(readFileSync(join(wt, "a.txt"), "utf8")).toBe("a2\n");
      expect(existsSync(join(wt, "c.txt"))).toBe(true);
      expect(allRefs(fx.root)).toContain(`refs/heads/${branch}`);
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      const wtList = git(fx.root, ["worktree", "list", "--porcelain"]);
      expect(wtList).not.toContain("giwt-intake-patch-");
      const quarantined = readdirSync(join(fx.treeDir, "incoming", rec.id as string))
        .filter((n) => n.endsWith(".patch"))
        .sort();
      expect(quarantined).toEqual(seriesPatches(series));
      expect(captured()).toContain("placement intake");
    } finally {
      cleanup(fx);
    }
  });

  test("idempotent: second intake of same series is a no-op", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const firstId = records(fx)[0]!.id;
      chunks = [];
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already received");
      expect(captured()).toContain(firstId as string);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.id).toBe(firstId);
      expect(incomingWorktrees(fx).length).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("path audit: +++ b/../evil rejects pre-apply, recorded, no branch/worktree", async () => {
    const fx = makeProject();
    try {
      const series = mkdtempSync(join(scratchRoot(), "giwt-patch-evil-"));
      fx.cleanup.push(series);
      writeFileSync(
        join(series, "0001-evil.patch"),
        [
          "From: mallory <m@localhost>",
          "Subject: [PATCH] evil",
          "---",
          "diff --git a/x.txt b/../evil.txt",
          "--- a/x.txt",
          "+++ b/../evil.txt",
          "@@ -1 +1 @@",
          "-a",
          "+pwned",
          "",
        ].join("\n"),
      );
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      const rec = recs[0]!;
      expect(rec.state).toBe("rejected");
      expect(rec.reject_reason as string).toContain("0001-evil.patch");
      expect(rec.reject_reason as string).toContain("../evil.txt");
      expect((rec.verification as Record<string, unknown>).path_audit).toBe("failed");
      expect(allRefs(fx.root)).not.toContain("incoming/");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(incomingWorktrees(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("broken second patch: reject names failing index 2, no final/temp branch or worktree", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      const patches = seriesPatches(series);
      expect(patches.length).toBe(2);
      const second = join(series, patches[1]!);
      const text = readFileSync(second, "utf8");
      const corrupted = text.replace("\n-a\n", "\n-WRONG-CONTEXT\n");
      expect(corrupted).not.toBe(text);
      writeFileSync(second, corrupted);
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      const rec = recs[0]!;
      expect(rec.state).toBe("rejected");
      expect(rec.reject_reason as string).toContain("patch 2");
      expect(rec.reject_reason as string).toContain(patches[1]!);
      expect(allRefs(fx.root)).not.toContain("incoming/");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
      expect(incomingWorktrees(fx).length).toBe(0);
      expect(git(fx.root, ["worktree", "list", "--porcelain"])).not.toContain("giwt-intake-patch-");
    } finally {
      cleanup(fx);
    }
  });

  test("stale base: --base older sha lands with stale_by > 0", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      commitFile(fx.root, "e.txt", "e\n", "root-advance");
      capture();
      await placement(["intake", "--series", series, "--base", fx.baseSha], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const rec = records(fx)[0]!;
      expect(rec.state).toBe("worktree-created");
      const refs = rec.refs as Record<string, unknown>;
      expect(refs.base_ref).toBe(fx.baseSha);
      expect(refs.base_sha).toBe(fx.baseSha);
      expect(refs.stale_by as number).toBeGreaterThan(0);
      expect(refs.stale_by).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("usage-class: missing dir, empty dir, and zero .patch exit 1 with no record", async () => {
    const fx = makeProject();
    try {
      const empty = mkdtempSync(join(scratchRoot(), "giwt-patch-empty-"));
      fx.cleanup.push(empty);
      writeFileSync(join(empty, "notes.txt"), "not a patch\n");
      capture();
      await placement(["intake", "--series", join(empty, "nope")], fx.config);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      chunks = [];
      await placement(["intake", "--series", empty], fx.config);
      expect(process.exitCode).toBe(1);
      expect(existsSync(join(fx.treeDir, ".incoming.jsonl"))).toBe(false);
      expect(records(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("usage: --series without value and --series+bundle both exit 1, no record", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      capture();
      await placement(["intake", "--series"], fx.config);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      chunks = [];
      await placement(["intake", join(series, "whatever.bundle"), "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("usage: giwt placement intake");
      expect(records(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("missing --base ref rejects recorded, nothing created", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      capture();
      await placement(["intake", "--series", series, "--base", "no-such-ref-xyz"], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(recs[0]!.reject_reason as string).toContain("no-such-ref-xyz");
      expect(allRefs(fx.root)).not.toContain("incoming/");
      expect(incomingWorktrees(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("cap: series over 64 MiB rejects recorded", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      const first = join(series, seriesPatches(series)[0]!);
      truncateSync(first, PATCH_SERIES_CAP_BYTES + 1);
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(recs[0]!.reject_reason as string).toContain("exceeds cap");
      expect(allRefs(fx.root)).not.toContain("incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("diverged: root unrelated to applied head rolls back + rejects", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      git(contrib, ["checkout", "-q", "--orphan", "orphan"]);
      git(contrib, ["rm", "-rf", "."]);
      commitFile(contrib, "z.txt", "z\n", "orphan-root");
      git(fx.root, ["fetch", "-q", contrib, "orphan:refs/heads/root-orphan"]);
      const series = makeSeries(fx);
      const config: WorktreeConfig = {
        ...fx.config,
        settings: {
          ...fx.config.settings,
          branches: { protected: ["root-orphan"], root: "root-orphan" },
        },
      };
      capture();
      await placement(["intake", "--series", series, "--base", fx.baseSha], config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.reject_reason as string).toContain("diverged history");
      expect(allRefs(fx.root)).not.toContain("incoming/");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
    } finally {
      cleanup(fx);
    }
  });

  test("missing root ref after register: rollback final ref + reject", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      const config: WorktreeConfig = {
        ...fx.config,
        settings: {
          ...fx.config.settings,
          branches: { protected: ["master"], root: "no-such-root" },
        },
      };
      capture();
      await placement(["intake", "--series", series, "--base", fx.baseSha], config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.reject_reason as string).toContain("no-such-root");
      expect(allRefs(fx.root)).not.toContain("incoming/");
      expect(allRefs(fx.root)).not.toContain("incoming-tmp");
    } finally {
      cleanup(fx);
    }
  });

  test("placement variants: repo-tree treeDir lands with placement repo-tree", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      const inside = join(fx.root, "tree-inside");
      mkdirSync(inside, { recursive: true });
      const config: WorktreeConfig = { ...fx.config, treeDir: inside };
      capture();
      await placement(["intake", "--series", series], config);
      expect(process.exitCode ?? 0).toBe(0);
      const recPath = join(inside, ".incoming.jsonl");
      const rec = JSON.parse(readFileSync(recPath, "utf8").trim()) as Record<string, unknown>;
      expect((rec.target as Record<string, unknown>).placement).toBe("repo-tree");
    } finally {
      cleanup(fx);
    }
  });

  test("placement variants: deep treeDir lands with placement absolute", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      const deepBase = mkdtempSync(join(scratchRoot(), "giwt-patch-abs-"));
      fx.cleanup.push(deepBase);
      const deep = join(deepBase, "deep", "tree");
      mkdirSync(deep, { recursive: true });
      const config: WorktreeConfig = { ...fx.config, treeDir: deep };
      capture();
      await placement(["intake", "--series", series], config);
      expect(process.exitCode ?? 0).toBe(0);
      const rec = JSON.parse(readFileSync(join(deep, ".incoming.jsonl"), "utf8").trim()) as Record<
        string,
        unknown
      >;
      expect((rec.target as Record<string, unknown>).placement).toBe("absolute");
    } finally {
      cleanup(fx);
    }
  });

  test("provenance append blocked by held ledger lock: loud exit 1 after landing", async () => {
    const fx = makeProject();
    try {
      const series = makeSeries(fx);
      mkdirSync(join(fx.treeDir, ".ledger.lock"), { recursive: true });
      capture();
      await placement(["intake", "--series", series], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("provenance append failed");
      expect(records(fx).length).toBe(0);
      // Worktree+branch were created before the append (mirrors bundle path).
      expect(allRefs(fx.root)).toContain("refs/heads/incoming/alice-");
      expect(incomingWorktrees(fx).length).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("auditPatchText: rename/copy traversal caught, /dev/null sides allowed", () => {
    expect(auditPatchText("rename from ../evil.txt\n")).toBe("../evil.txt");
    expect(auditPatchText("copy to /abs/evil.txt\n")).toBe("/abs/evil.txt");
    expect(auditPatchText("--- /dev/null\n+++ b/new.txt\n")).toBeNull();
    expect(auditPatchText("--- a/dead.txt\n+++ /dev/null\n")).toBeNull();
    expect(auditPatchText("+++ b/normal/path.txt\n")).toBeNull();
  });
});
