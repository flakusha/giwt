// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `placement intake --remote` failure seams unreachable with a real git:
 * scratch-init nonzero, head rev-parse nonzero, and non-`IntakeReject`
 * throws from the verify stage. Only argv-scoped runGit calls are
 * intercepted (mode-switched); all other git calls run for real via a
 * local spawnSync delegation identical to verify's runGit. (Spreading
 * the actual module was tried first: bun hoists mock.module above the
 * namespace import, so the "actual" binding is the mock itself and the
 * delegation recurses — this full-stub shape mirrors
 * placement-intake-throw.test.ts instead.) Isolated file: other suites
 * import the real module in their own files.
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";

type Mode = "off" | "init-fail" | "head-fail" | "audit-throw";
let mode: Mode = "off";

class StubReject extends Error {
  readonly stage: "bundle_verify" | "fsck" | "path_audit" | "refname" | "heads" | "signature";
  constructor(stage: StubReject["stage"], reason: string) {
    super(reason);
    this.stage = stage;
  }
}

interface RunResult {
  code: number;
  out: string;
  err: string;
}

function realRunGit(root: string, args: string[]): RunResult {
  const r = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

/** Faithful copy of verify's parseArgs (fetch + bundle forms). */
function stubParseArgs(args: string[]) {
  const positional: string[] = [];
  let remote: string | undefined;
  let principal: string | undefined;
  let machine: string | undefined;
  let signature: string | undefined;
  let requireSignature = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (flag: string): string | undefined => {
      if (arg === flag) return args[++i];
      return arg.startsWith(`${flag}=`) ? arg.slice(flag.length + 1) : undefined;
    };
    let v: string | undefined;
    if ((v = value("--principal")) !== undefined) principal = v;
    else if ((v = value("--machine")) !== undefined) machine = v;
    else if ((v = value("--signature")) !== undefined) signature = v;
    else if ((v = value("--remote")) !== undefined) remote = v;
    else if (arg === "--require-signature") requireSignature = true;
    else if (arg.startsWith("-")) return null;
    else positional.push(arg);
  }
  if (principal === "" || machine === "" || signature === "" || remote === "") return null;
  if (remote !== undefined) {
    if (
      positional.length !== 1 || positional[0] === "" || signature !== undefined || requireSignature
    ) return null;
    return {
      remote,
      ref: positional[0]!,
      requireSignature,
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  }
  if (positional.length !== 1 || positional[0] === "") return null;
  return {
    bundle: positional[0]!,
    requireSignature,
    ...(principal !== undefined && { principal }),
    ...(machine !== undefined && { machine }),
    ...(signature !== undefined && { signature }),
  };
}

mock.module("./placement-intake-verify", () => ({
  IntakeReject: StubReject,
  parseArgs: stubParseArgs,
  sanitizePrincipal: (raw: string): string => {
    const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    return cleaned === "" ? "unknown" : cleaned;
  },
  sha256File: async () => "0".repeat(64),
  removeScratch: (scratch: string) => {
    rmSync(scratch, { recursive: true, force: true });
  },
  runGit: (root: string, args: string[]): RunResult => {
    if (mode === "init-fail" && args[0] === "init") {
      return { code: 128, out: "", err: "mock init failed" };
    }
    if (mode === "head-fail" && args.includes("refs/heads/intake-head^{commit}")) {
      return { code: 128, out: "", err: "mock rev-parse failed" };
    }
    return realRunGit(root, args);
  },
  auditTree: () => {
    if (mode === "audit-throw") throw new Error("boom-audit");
  },
  verifyBundle: () => {
    throw new Error("unused in fetch-vector tests");
  },
  verifySignature: () => ({ status: "absent" }),
}));

import { placement } from "./placement";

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
  mode = "off";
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
  const root = mkdtempSync(join(scratchRoot(), "giwt-fetch-throw-proj-"));
  initRepo(root);
  commitFile(root, "a.txt", "a\n", "c1");
  commitFile(root, "b.txt", "b\n", "c2");
  const treeDir = mkdtempSync(join(scratchRoot(), "giwt-fetch-throw-tree-"));
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { root, treeDir, config, cleanup: [root, treeDir] };
}

function makeBareRemote(fx: Fixture): string {
  const publisher = mkdtempSync(join(scratchRoot(), "giwt-fetch-throw-pub-"));
  fx.cleanup.push(publisher);
  git(fx.root, ["clone", "-q", fx.root, publisher]);
  git(publisher, ["config", "user.email", "alice@localhost"]);
  git(publisher, ["config", "user.name", "alice"]);
  git(publisher, ["config", "commit.gpgsign", "false"]);
  git(publisher, ["checkout", "-q", "-b", "feature"]);
  commitFile(publisher, "c.txt", "c\n", "c3");
  const bare = mkdtempSync(join(scratchRoot(), "giwt-fetch-throw-bare-")) + ".git";
  fx.cleanup.push(bare);
  git(publisher, ["clone", "-q", "--bare", publisher, bare]);
  return bare;
}

function records(fx: Fixture): Record<string, unknown>[] {
  const p = join(fx.treeDir, ".incoming.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function incomingRefs(root: string): string {
  const proc = Bun.spawnSync(["git", "-C", root, "show-ref"], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return proc.stdout.toString();
}

function cleanup(fx: Fixture): void {
  for (const d of fx.cleanup) rmSync(d, { recursive: true, force: true });
}

describe("placement intake --remote (mocked seams)", () => {
  test("scratch init nonzero: exit 1 loud, no record, no project ref", async () => {
    const fx = makeProject();
    try {
      const bare = makeBareRemote(fx);
      mode = "init-fail";
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("scratch init failed");
      expect(records(fx)).toEqual([]);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("head rev-parse nonzero: exit 1 loud, no record, no project ref", async () => {
    const fx = makeProject();
    try {
      const bare = makeBareRemote(fx);
      mode = "head-fail";
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("cannot resolve head");
      expect(records(fx)).toEqual([]);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("non-IntakeReject from auditTree propagates out of dispatch", async () => {
    const fx = makeProject();
    try {
      const bare = makeBareRemote(fx);
      mode = "audit-throw";
      capture();
      await expect(
        placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config),
      ).rejects.toThrow("boom-audit");
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(records(fx)).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });
});
