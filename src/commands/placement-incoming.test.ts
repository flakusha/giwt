// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt placement incoming` — report-only classification of drop zones. */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { placement } from "./placement";
import { scanIncoming } from "./placement-incoming";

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

function git(root: string, args: string[]): void {
  const proc = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString().trim()}`);
  }
}

interface Fixture {
  root: string;
  treeDir: string;
  config: WorktreeConfig;
}

function makeRepo(): Fixture {
  process.env.NO_COLOR = "1";
  setOutputFormat("simple");
  const root = mkdtempSync(join(scratchRoot(), "giwt-incoming-"));
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  git(root, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const treeDir = join(root, "tree");
  mkdirSync(treeDir);
  return {
    root,
    treeDir,
    config: { repoRoot: root, worktreeRoot: root, treeDir, settings: DEFAULT_SETTINGS },
  };
}

/** Names + kinds + file contents / link targets under a root (no following). */
function snapshot(dir: string): string[] {
  const lines: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) lines.push(`${p} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) {
        lines.push(`${p}/`);
        walk(p);
      } else lines.push(`${p} ${readFileSync(p, "utf8")}`);
    }
  };
  walk(dir);
  return lines;
}

describe("placement incoming", () => {
  test("classifies entries, JSON shape + counts, symlink-to-worktree note, read-only", async () => {
    const fx = makeRepo();
    try {
      // A registered worktree inside treeDir for the symlink-to-wt note.
      git(fx.root, ["branch", "feat-wt"]);
      const wtPath = join(fx.treeDir, "feat-wt");
      git(fx.root, ["worktree", "add", "-q", wtPath, "feat-wt"]);

      const incoming = join(fx.root, "incoming");
      mkdirSync(join(incoming, "foreign"), { recursive: true });
      git(join(incoming, "foreign"), ["init", "-q", "-b", "main", "."]);
      mkdirSync(join(incoming, "plain-dir"));
      writeFileSync(join(incoming, "plain-dir", "note.txt"), "hello\n");
      writeFileSync(join(incoming, "plain.txt"), "data\n");
      symlinkSync(join(incoming, "plain-dir"), join(incoming, "link-dir"));
      symlinkSync(join(incoming, "nope"), join(incoming, "dangling"));
      symlinkSync(wtPath, join(incoming, "wt-link"));

      const before = snapshot(incoming);
      capture();
      await placement(["incoming"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const out = captured();
      expect(out).toContain("placement incoming report");
      expect(out).toContain(`root: ${incoming} (exists)`);
      expect(out).toContain("entries: 6 (dir: 1, file: 1, git-repo: 1, symlink: 3)");
      expect(out).toContain("  foreign  git-repo");
      expect(out).toContain("  plain-dir  dir");
      expect(out).toContain("  plain.txt  file");
      expect(out).toContain("  link-dir  symlink  -> ");
      expect(out).toContain("plain-dir");
      expect(out).toContain("  dangling  symlink  -> ");
      expect(out).toContain("broken");
      expect(out).toContain("  wt-link  symlink  -> ");
      expect(out).toContain("registered-worktree");

      capture();
      await placement(["incoming", "--json"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const parsed = JSON.parse(captured()) as {
        roots: { path: string; exists: boolean; }[];
        entries: { name: string; path: string; kind: string; note?: string; }[];
      };
      expect(parsed.roots).toEqual([
        { path: incoming, exists: true },
        { path: join(fx.treeDir, "incoming"), exists: false },
      ]);
      expect(parsed.entries.map((e) => [e.name, e.kind])).toEqual([
        ["dangling", "symlink"],
        ["foreign", "git-repo"],
        ["link-dir", "symlink"],
        ["plain-dir", "dir"],
        ["plain.txt", "file"],
        ["wt-link", "symlink"],
      ]);
      expect(parsed.entries[0]!.note).toContain("broken");
      expect(parsed.entries[5]!.note).toContain("registered-worktree");
      expect(parsed.entries[1]!.path).toBe(join(incoming, "foreign"));

      expect(snapshot(incoming)).toEqual(before);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("absent incoming dirs report exists:false, exit 0", async () => {
    const fx = makeRepo();
    try {
      capture();
      await placement(["incoming"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const out = captured();
      expect(out).toContain(`root: ${join(fx.root, "incoming")} (absent)`);
      expect(out).toContain(`root: ${join(fx.treeDir, "incoming")} (absent)`);
      expect(out).toContain("entries: 0");
      capture();
      await placement(["incoming", "--json"], fx.config);
      const parsed = JSON.parse(captured()) as { roots: unknown[]; entries: unknown[]; };
      expect(parsed.roots).toHaveLength(2);
      expect(parsed.entries).toEqual([]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("sibling treeDir/incoming is scanned; identical roots dedupe to one", async () => {
    const fx = makeRepo();
    try {
      const sibling = join(fx.root, "..", `${fx.root.split("/").pop()}.tree`);
      mkdirSync(join(sibling, "incoming"), { recursive: true });
      writeFileSync(join(sibling, "incoming", "sib.txt"), "sib\n");
      const siblingConfig: WorktreeConfig = { ...fx.config, treeDir: sibling };
      try {
        capture();
        await placement(["incoming"], siblingConfig);
        expect(process.exitCode ?? 0).toBe(0);
        expect(captured()).toContain(`root: ${join(sibling, "incoming")} (exists)`);
        expect(captured()).toContain("  sib.txt  file");

        // treeDir == repoRoot collapses both roots into one.
        const dedupConfig: WorktreeConfig = { ...fx.config, treeDir: fx.root };
        mkdirSync(join(fx.root, "incoming"), { recursive: true });
        writeFileSync(join(fx.root, "incoming", "once.txt"), "1\n");
        capture();
        await placement(["incoming", "--json"], dedupConfig);
        const parsed = JSON.parse(captured()) as {
          roots: unknown[];
          entries: { name: string; }[];
        };
        expect(parsed.roots).toHaveLength(1);
        expect(parsed.entries.map((e) => e.name)).toEqual(["once.txt"]);
      } finally {
        rmSync(sibling, { recursive: true, force: true });
      }
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("unknown flag is a usage error with exit 1", async () => {
    const fx = makeRepo();
    try {
      capture();
      await placement(["incoming", "--bogus"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("usage: giwt placement incoming [--json]");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("incoming root that is a file: scan exits 1", async () => {
    const fx = makeRepo();
    try {
      writeFileSync(join(fx.root, "incoming"), "not a dir\n");
      capture();
      await placement(["incoming"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("placement incoming:");
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("non-repo root: porcelain failure degrades to absent roots", async () => {
    const fx = makeRepo();
    try {
      const bogus: WorktreeConfig = {
        ...fx.config,
        repoRoot: join(fx.root, "no-such-repo"),
        treeDir: join(fx.root, "no-such-repo", "tree"),
      };
      const report = await scanIncoming(bogus);
      expect(report.roots.every((r) => !r.exists)).toBe(true);
      expect(report.entries).toEqual([]);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });

  test("fifo entry classifies as other; unreadable root exits 1", async () => {
    const fx = makeRepo();
    try {
      const incoming = join(fx.root, "incoming");
      mkdirSync(incoming);
      const fifoPath = join(incoming, "pipe");
      const mk = Bun.spawnSync(["mkfifo", fifoPath], { stdout: "pipe", stderr: "pipe" });
      if (mk.exitCode === 0) {
        capture();
        await placement(["incoming", "--json"], fx.config);
        expect(process.exitCode ?? 0).toBe(0);
        const parsed = JSON.parse(captured()) as {
          entries: { name: string; path: string; kind: string; }[];
        };
        expect(parsed.entries).toEqual([{ name: "pipe", path: fifoPath, kind: "other" }]);
        // Read-only: fifo still there, still a fifo (lstat only, never opened).
        expect(lstatSync(fifoPath).isFIFO()).toBe(true);
        capture();
        await placement(["incoming"], fx.config);
        expect(captured()).toContain("  pipe  other");
      }
      chmodSync(incoming, 0o000);
      try {
        capture();
        await placement(["incoming"], fx.config);
        expect(process.exitCode).toBe(1);
        expect(captured()).toContain("placement incoming:");
      } finally {
        chmodSync(incoming, 0o755);
      }
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
});
