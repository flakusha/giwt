// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * runSync end-to-end coverage (src/tickets/sync-index.ts).
 *
 * Every test drives the real reconciler against a scratch repo built from
 * ticket .md files, a hand-written index.json, and — for registry-dependent
 * paths — real issues created through the `git issue` CLI. Each report
 * category, --fix application branch, refusal path, and lock path is
 * asserted through observable state: index.json bytes, git issue state,
 * exit code, onSummary counts, and the rendered report on stdout.
 *
 * Nothing depends on the giwt checkout itself. Registry-dependent tests
 * live in a `describe.skipIf(!GIT_ISSUE_AVAILABLE)` block gated by a probe
 * run at module load, so a machine without the CLI still runs the rest.
 */

import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { scratchRoot } from "../utils/scratch-tmp";
import { parseTicketFile, runSync, type SyncSummary } from "./sync-index";
import { type IndexEntry } from "./sync-ticket";

// ── Fixture helpers ────────────────────────────────────────────

/** Hermetic env for fixture git calls: concurrent test files may mutate
 * process.env (e.g. GNUPGHOME); spawned git must not inherit that. */
function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_") || key === "GNUPGHOME") continue;
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function gitOut(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: gitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout.toString();
}

/** Probe the `git issue` CLI in a throwaway repo (module load, once). */
function probeGitIssueCli(): boolean {
  const dir = mkdtempSync(join(scratchRoot(), "giwt-git-issue-probe-"));
  try {
    gitOut(dir, "init", "-q", "-b", "main");
    gitOut(dir, "config", "user.email", "giwt-test@example.com");
    gitOut(dir, "config", "user.name", "giwt test");
    gitOut(dir, "config", "commit.gpgsign", "false");
    writeFileSync(join(dir, "seed.txt"), "seed\n");
    gitOut(dir, "add", "-A");
    gitOut(dir, "commit", "-q", "-m", "seed");
    gitOut(dir, "issue", "ls", "--all", "--format", "oneline");
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const GIT_ISSUE_AVAILABLE = probeGitIssueCli();

function tempDir(): string {
  return mkdtempSync(join(scratchRoot(), "giwt-sync-run-"));
}

/** Scratch git repo with one seed commit (git repo → `git issue ls` works). */
function makeRepo(dir: string): string {
  const root = join(dir, "repo");
  mkdirSync(root, { recursive: true });
  gitOut(root, "init", "-q", "-b", "main");
  gitOut(root, "config", "user.email", "giwt-test@example.com");
  gitOut(root, "config", "user.name", "giwt test");
  gitOut(root, "config", "commit.gpgsign", "false");
  writeFileSync(join(root, "seed.txt"), "seed\n");
  gitOut(root, "add", "-A");
  gitOut(root, "commit", "-q", "-m", "seed");
  return root;
}

/** The hash readGitIssues would record for `title` (7-char prefix, as listed). */
function issueHash(root: string, title: string): string {
  for (const line of gitOut(root, "issue", "ls", "--all", "--format", "oneline").split("\n")) {
    const m = line.match(/^([0-9a-f]{7,40})\s+(open|closed|done)\s+(.*)$/);
    if (m?.[3] === title) return m[1]!.slice(0, 7);
  }
  throw new Error(`git issue not found: ${title}`);
}

function createIssue(root: string, title: string): string {
  gitOut(root, "issue", "create", title, "-m", "fixture issue body");
  return issueHash(root, title);
}

function closeIssue(root: string, hash: string): void {
  gitOut(root, "issue", "state", hash, "--close", "-m", "fixture close");
}

/** Current registry state of `hash`, or null when it is gone. */
function issueState(root: string, hash: string): string | null {
  for (const line of gitOut(root, "issue", "ls", "--all", "--format", "oneline").split("\n")) {
    const m = line.match(/^([0-9a-f]{7,40})\s+(open|closed|done)\s+(.*)$/);
    if (m && m[1]!.slice(0, 7) === hash) return m[2]!;
  }
  return null;
}

interface TicketSpec {
  /** Heading prefix; default TASK. */
  kind?: string;
  status?: string;
  priority?: string;
  epic?: string;
  project?: string;
  tags?: string;
  linearId?: string;
  /** Explicit `git issue: <hash>` reference appended to the file. */
  issue?: string;
  body?: string;
}
interface WriteTicketOpts {
  root: string;
  filename: string;
  title: string;
  spec?: TicketSpec;
  ticketsPath?: string;
}

function writeTicket({
  root,
  filename,
  title,
  spec = {},
  ticketsPath = ".plan/tickets",
}: WriteTicketOpts): void {
  const dir = join(root, ticketsPath);
  mkdirSync(dir, { recursive: true });
  const lines = [
    `# ${spec.kind ?? "TASK"}: ${title}`,
    "",
    `**Status:** ${spec.status ?? "open"}`,
    `**Priority:** ${spec.priority ?? "medium"}`,
  ];
  if (spec.epic) lines.push(`**Epic:** ${spec.epic}`);
  if (spec.project) lines.push(`**Project:** ${spec.project}`);
  if (spec.tags) lines.push(`**Tags:** ${spec.tags}`);
  if (spec.linearId) lines.push(`**Linear-Id:** ${spec.linearId}`);
  lines.push("", spec.body ?? "Fixture body.");
  if (spec.issue) lines.push("", `git issue: ${spec.issue}`);
  writeFileSync(join(dir, filename), `${lines.join("\n")}\n`);
}

function indexEntry(overrides: Partial<IndexEntry>): IndexEntry {
  return {
    hash: "pending",
    extid: "TASK-X",
    type: "TASK",
    title: "Some task",
    label: "task",
    priority: "medium",
    epic: "EPIC-1",
    project: "",
    tags: [],
    source: "",
    ...overrides,
  };
}

interface WriteIndexOpts {
  root: string;
  entries: Record<string, IndexEntry>;
  ticketsPath?: string;
}
function writeIndex({ root, entries, ticketsPath = ".plan/tickets" }: WriteIndexOpts): void {
  const dir = join(root, ticketsPath);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.json"), `${JSON.stringify(entries, null, 2)}\n`);
}

function readIndex(
  root: string,
  ticketsPath = ".plan/tickets",
): Record<string, IndexEntry> {
  return JSON.parse(readFileSync(join(root, ticketsPath, "index.json"), "utf8"));
}

function indexBytes(root: string, ticketsPath = ".plan/tickets"): string {
  return readFileSync(join(root, ticketsPath, "index.json"), "utf8");
}

/** Leftover atomic-write temporaries or a fix-mode lock. */
function residue(root: string, ticketsPath = ".plan/tickets"): string[] {
  return readdirSync(join(root, ticketsPath)).filter(
    (f) => f === ".index-sync.lock" || f.startsWith("index.json.tmp-"),
  );
}

/** Run `fn` with stdout+stderr captured, returning the exit code and text. */
function runCaptured(fn: () => number): { exit: number; out: string; } {
  const chunks: string[] = [];
  const push = (chunk: unknown): boolean => {
    chunks.push(String(chunk));
    return true;
  };
  const outSpy = spyOn(process.stdout, "write").mockImplementation(push as never);
  const errSpy = spyOn(process.stderr, "write").mockImplementation(push as never);
  try {
    return { exit: fn(), out: chunks.join("") };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

/** Rendered report rows for a category, independent of directory order. */
function listedRows(text: string, prefix: string): string[] {
  return text.split("\n").filter((line) => line.startsWith(prefix));
}

// ── Refusal + dry-run report ───────────────────────────────────

describe("runSync report and refusal paths", () => {
  test("missing tickets directory refuses without calling onSummary", () => {
    const dir = tempDir();
    try {
      const summaries: SyncSummary[] = [];
      const { exit, out } = runCaptured(() =>
        runSync(join(dir, "absent"), { onSummary: (s) => summaries.push(s) })
      );
      expect(exit).toBe(1);
      expect(summaries).toEqual([]);
      expect(out).toContain("Tickets directory not found");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("dry-run reports orphan files and phantom entries, writing nothing", () => {
    const dir = tempDir();
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-ORPHAN-ONE.md",
        title: "orphan one",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-PHANTOM-ONE": indexEntry({
            extid: "TASK-PHANTOM-ONE",
            title: "phantom one",
            source: ".plan/tickets/missing.md",
          }),
        },
      });
      const before = indexBytes(root);

      const summaries: SyncSummary[] = [];
      const { exit, out } = runCaptured(() =>
        runSync(root, { onSummary: (s) => summaries.push(s) })
      );

      expect(exit).toBe(1);
      expect(summaries).toEqual([{
        tickets: 1,
        fixesApplied: 0,
        issuesRemaining: 2,
        advisoryRemaining: 0,
      }]);
      expect(indexBytes(root)).toBe(before);
      expect(out).toContain("Orphan files (.md not in index): 1");
      expect(out).toContain("TASK-ORPHAN-ONE.md");
      expect(out).toContain("Phantom entries (index has no .md): 1");
      expect(out).toContain("TASK-PHANTOM-ONE");
      expect(out).toContain("🟢 No hash mismatches");
      expect(out).toContain("🟢 No missing hashes");
      expect(out).toContain("2 actionable issue(s) found");
      expect(out).toContain("Run with --fix to apply automatic fixes");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("long category lists truncate non-verbose and expand under --verbose", () => {
    const dir = tempDir();
    try {
      const root = join(dir, "root");
      const entries: Record<string, IndexEntry> = {};
      for (let i = 1; i <= 12; i++) {
        const n = String(i).padStart(2, "0");
        writeTicket({
          root: root,
          filename: `TASK-ORPHAN-${n}.md`,
          title: `orphan ${n}`,
          spec: { epic: "EPIC-1" },
        });
        entries[`TASK-PHANTOM-${n}`] = indexEntry({
          extid: `TASK-PHANTOM-${n}`,
          title: `phantom ${n}`,
          source: `.plan/tickets/gone-${n}.md`,
        });
        writeTicket({ root: root, filename: `TASK-BOUND-${n}.md`, title: `bound ${n}` });
        entries[`TASK-BOUND-${n}`] = indexEntry({
          extid: `TASK-BOUND-${n}`,
          title: `bound ${n}`,
          epic: "",
          source: `.plan/tickets/TASK-BOUND-${n}.md`,
        });
      }
      writeIndex({ root: root, entries: entries });

      const terse = runCaptured(() => runSync(root, {}));
      expect(terse.exit).toBe(1);
      expect(terse.out).toContain("Orphan files (.md not in index): 12");
      expect(terse.out).toContain("Phantom entries (index has no .md): 12");
      expect(terse.out).toContain("Unbound to epic (advisory, non-gating): 12");
      expect(terse.out).toContain("... and 2 more");
      // Directory order is not stable, so count rendered rows, not names.
      expect(listedRows(terse.out, "   TASK-ORPHAN-")).toHaveLength(10);
      expect(listedRows(terse.out, "   TASK-PHANTOM-")).toHaveLength(10);
      expect(listedRows(terse.out, "   TASK-BOUND-")).toHaveLength(10);

      const loud = runCaptured(() => runSync(root, { verbose: true }));
      expect(loud.exit).toBe(1);
      expect(listedRows(loud.out, "   TASK-ORPHAN-")).toHaveLength(12);
      expect(listedRows(loud.out, "   TASK-PHANTOM-")).toHaveLength(12);
      expect(listedRows(loud.out, "   TASK-BOUND-")).toHaveLength(12);
      expect(loud.out).not.toContain("... and 2 more");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("corrupt index.json fails closed instead of being regenerated", () => {
    const dir = tempDir();
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-CORRUPT.md",
        title: "corrupt index",
        spec: { epic: "EPIC-1" },
      });
      mkdirSync(join(root, ".plan/tickets"), { recursive: true });
      writeFileSync(join(root, ".plan/tickets/index.json"), "not json{{");

      expect(() => runSync(root, {})).toThrow(/invalid JSON/);
      expect(indexBytes(root)).toBe("not json{{");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix refuses when the git issue registry is unreadable", () => {
    const dir = tempDir();
    try {
      // Plain directory: `git issue ls` cannot run here at all.
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-NO-REGISTRY.md",
        title: "no registry",
        spec: { epic: "EPIC-1" },
      });

      const summaries: SyncSummary[] = [];
      const { exit, out } = runCaptured(() =>
        runSync(root, { fix: true, onSummary: (s) => summaries.push(s) })
      );

      expect(exit).toBe(1);
      expect(summaries).toEqual([]);
      // Not a git repo → the CLI exits 128; the "failed" class names the
      // exit status and points at manual inspection, not a missing tool.
      expect(out).toContain("git issue ls failed (exit 128");
      expect(out).toContain("git issue ls failed");
      expect(out).toContain("run 'git issue ls --all' manually to inspect the store.");
      expect(existsSync(join(root, ".plan/tickets/index.json"))).toBe(false);
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix blames a slow registry, not a missing CLI, when ls times out", () => {
    const dir = tempDir();
    const shimDir = join(dir, "bin");
    mkdirSync(shimDir, { recursive: true });
    // `git` shim: the real CLI for everything except `git issue ls`, which
    // sleeps past the injected timeout — reproducing a large-registry walk
    // without needing thousands of real issues.
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = join(shimDir, "git");
    writeFileSync(
      shim,
      "#!/bin/sh\nif [ \"$1\" = \"issue\" ]; then sleep 2; exit 0; fi\n"
        + `exec "${realGit}" "$@"\n`,
    );
    chmodSync(shim, 0o755);
    const prevPath = process.env.PATH;
    process.env.PATH = `${shimDir}:${prevPath}`;
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-SLOW-REGISTRY.md",
        title: "slow registry",
        spec: { epic: "EPIC-1" },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true, issueLsTimeoutMs: 100 }));

      expect(exit).toBe(1);
      expect(out).toContain("git issue ls exceeded 0.1s — refusing to --fix.");
      expect(out).toContain("git issue ls timed out after 0.1s");
      // The old misattribution must not appear on the timeout path.
      expect(out).not.toContain("git issue CLI unavailable");
    } finally {
      process.env.PATH = prevPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix blames a missing git, not a broken registry, when git is absent", () => {
    const dir = tempDir();
    // PATH without any git: the shell's command lookup exits 127 — the
    // "missing" class, distinct from both timeout and nonzero CLI exit.
    const emptyBin = join(dir, "empty-bin");
    mkdirSync(emptyBin, { recursive: true });
    const prevPath = process.env.PATH;
    process.env.PATH = emptyBin;
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-NO-GIT.md",
        title: "no git",
        spec: { epic: "EPIC-1" },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(1);
      expect(out).toContain("git executable not found — refusing to --fix.");
      expect(out).toContain("(git executable not found)");
      expect(out).toContain("install git (or fix PATH) and re-run.");
      // Neither sibling class may bleed into this message.
      expect(out).not.toContain("git issue ls failed");
      expect(out).not.toContain("timed out");
    } finally {
      process.env.PATH = prevPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix blames a missing git-issue CLI when the subcommand is absent", () => {
    const dir = tempDir();
    const shimDir = join(dir, "bin");
    mkdirSync(shimDir, { recursive: true });
    // git is present; only its `issue` subcommand is missing (exit 1, not 127).
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = join(shimDir, "git");
    writeFileSync(
      shim,
      "#!/bin/sh\nif [ \"$1\" = \"issue\" ]; then echo \"git: 'issue' is not a git command. See 'git --help'.\" >&2; exit 1; fi\n"
        + `exec "${realGit}" "$@"\n`,
    );
    chmodSync(shim, 0o755);
    const prevPath = process.env.PATH;
    process.env.PATH = `${shimDir}:${prevPath}`;
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-NO-ISSUE-CLI.md",
        title: "no issue cli",
        spec: { epic: "EPIC-1" },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(1);
      expect(out).toContain("git-issue CLI not found");
      expect(out).toContain("git-issue CLI not found — refusing to --fix.");
      expect(out).toContain("install git-issue");
      expect(out).not.toContain("inspect the store");
      expect(out).not.toContain("git executable not found");
    } finally {
      process.env.PATH = prevPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix blames a failing CLI, not a missing tool, when ls exits nonzero", () => {
    const dir = tempDir();
    const shimDir = join(dir, "bin");
    mkdirSync(shimDir, { recursive: true });
    // `git` shim: `git issue ls` dies with a nonzero status and a stderr
    // line — a corrupt/damaged store, present but unusable.
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const shim = join(shimDir, "git");
    writeFileSync(
      shim,
      "#!/bin/sh\nif [ \"$1\" = \"issue\" ]; then echo 'fatal: corrupted issue store' >&2; exit 3; fi\n"
        + `exec "${realGit}" "$@"\n`,
    );
    chmodSync(shim, 0o755);
    const prevPath = process.env.PATH;
    process.env.PATH = `${shimDir}:${prevPath}`;
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-BROKEN-STORE.md",
        title: "broken store",
        spec: { epic: "EPIC-1" },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(1);
      expect(out).toContain(
        "git issue ls failed (exit 3: fatal: corrupted issue store) — refusing to --fix.",
      );
      expect(out).toContain("run 'git issue ls --all' manually to inspect the store.");
      // Neither sibling class may bleed into this message.
      expect(out).not.toContain("git executable not found");
      expect(out).not.toContain("timed out");
    } finally {
      process.env.PATH = prevPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix on an in-sync index reports nothing to fix and leaves bytes alone", () => {
    const dir = tempDir();
    try {
      const root = join(dir, "root");
      writeTicket({
        root: root,
        filename: "TASK-OK.md",
        title: "ok ticket",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-OK": indexEntry({
            extid: "TASK-OK",
            title: "ok ticket",
            status: "open", // defined → no backfill pending → genuinely in sync
            source: ".plan/tickets/TASK-OK.md",
          }),
        },
      });
      const before = indexBytes(root);

      const clean = runCaptured(() => runSync(root, { fix: true }));
      expect(clean.exit).toBe(0);
      expect(clean.out).toContain("Nothing to fix");
      expect(clean.out).toContain("Index is in sync");
      expect(indexBytes(root)).toBe(before);
      expect(residue(root)).toEqual([]);

      // One placeholder hash is advisory-only: still exit 0, but reported.
      writeIndex({
        root: root,
        entries: {
          "TASK-OK": indexEntry({
            extid: "TASK-OK",
            title: "ok ticket",
            status: "open",
            hash: "zzzzzzz",
            source: ".plan/tickets/TASK-OK.md",
          }),
        },
      });
      const advisory = runCaptured(() => runSync(root, {}));
      expect(advisory.exit).toBe(0);
      expect(advisory.out).toContain("Placeholder hashes (no git issue, not a commit): 1");
      expect(advisory.out).toContain("Index is in sync (1 advisory)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parseTicketFile returns null when the path is unreadable", () => {
    const dir = tempDir();
    try {
      expect(parseTicketFile(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parseTicketFile derives the type from the filename without a heading prefix", () => {
    const dir = tempDir();
    try {
      const tickets = join(dir, ".plan/tickets");
      mkdirSync(tickets, { recursive: true });
      const typed = join(tickets, "FEAT-guess-me.md");
      writeFileSync(typed, "# Guess me\n\n**Status:** open\n");
      expect(parseTicketFile(typed)?.type).toBe("FEAT");

      const untyped = join(tickets, "mystery-file.md");
      writeFileSync(untyped, "# Mystery\n");
      expect(parseTicketFile(untyped)?.type).toBe("TASK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── Registry-backed dry-run, --fix, locks ──────────────────────

describe.skipIf(!GIT_ISSUE_AVAILABLE)("runSync with a real git issue registry", () => {
  test("dry-run classifies hash, placeholder, status, link, stale and orphan issues", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iMismatch = createIssue(root, "TASK-999: unrelated zebra nonsense");
      const iStatus = createIssue(root, "TASK-STATUS: status thing");
      closeIssue(root, iStatus);
      const iNoHash = createIssue(root, "TASK-NOHASH: needs hash");
      const iStale = createIssue(root, "TASK-STALE: stale open issue");
      const iFloating = createIssue(root, "TASK-FLOATING-ISSUE: no index entry");

      writeTicket({
        root: root,
        filename: "TASK-MISMATCH.md",
        title: "quarterly purple",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-PLACEHOLDER.md",
        title: "placeholder ticket",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-STATUS.md",
        title: "status thing",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-NOHASH.md",
        title: "needs hash",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-STALE.md",
        title: "stale open issue",
        spec: { status: "done", epic: "EPIC-1" },
      });
      writeTicket({ root: root, filename: "TASK-UNBOUND.md", title: "unbound ticket" });

      writeIndex({
        root: root,
        entries: {
          "TASK-MISMATCH": indexEntry({
            extid: "TASK-MISMATCH",
            title: "quarterly purple",
            hash: iMismatch,
            source: ".plan/tickets/TASK-MISMATCH.md",
          }),
          "TASK-PLACEHOLDER": indexEntry({
            extid: "TASK-PLACEHOLDER",
            title: "placeholder ticket",
            hash: "zzzzzzz",
            source: ".plan/tickets/TASK-PLACEHOLDER.md",
          }),
          "TASK-STATUS": indexEntry({
            extid: "TASK-STATUS",
            title: "status thing",
            hash: iStatus,
            status: "open",
            source: ".plan/tickets/TASK-STATUS.md",
          }),
          "TASK-NOHASH": indexEntry({
            extid: "TASK-NOHASH",
            title: "needs hash",
            hash: "pending",
            source: ".plan/tickets/TASK-NOHASH.md",
          }),
          "TASK-STALE": indexEntry({
            extid: "TASK-STALE",
            title: "stale open issue",
            hash: iStale,
            git_issue: iStale,
            status: "done",
            source: ".plan/tickets/TASK-STALE.md",
          }),
          "TASK-UNBOUND": indexEntry({
            extid: "TASK-UNBOUND",
            title: "unbound ticket",
            epic: "",
            source: ".plan/tickets/TASK-UNBOUND.md",
          }),
        },
      });

      const terse = runCaptured(() => runSync(root, {}));
      expect(terse.exit).toBe(1);
      expect(terse.out).toContain("Hash mismatches: 1");
      expect(terse.out).toContain(
        `TASK-MISMATCH: index=${iMismatch} → git="TASK-999: unrelated zebra nonsense" (open)`,
      );
      expect(terse.out).toContain("Placeholder hashes (no git issue, not a commit): 1");
      expect(terse.out).toContain("TASK-PLACEHOLDER: index=zzzzzzz");
      expect(terse.out).toContain("Status mismatches: 1");
      expect(terse.out).toContain("TASK-STATUS: index=open vs git=done");
      expect(terse.out).toContain("Missing hashes (could be linked): 1");
      expect(terse.out).toContain(`TASK-NOHASH: → ${iNoHash}`);
      expect(terse.out).toContain(
        "Missing git_issue links (index entry has no git_issue field): 2",
      );
      expect(terse.out).toContain("Stale open git issues (index=done, git=open): 1");
      expect(terse.out).toContain(`TASK-STALE: git issue ${iStale} still open`);
      expect(terse.out).toContain("Orphan git issues (open, no index entry): 2");
      expect(terse.out).toContain(
        `${iFloating} TASK-FLOATING-ISSUE: TASK-FLOATING-ISSUE: no index entry`,
      );
      expect(terse.out).toContain("Unbound to epic (advisory, non-gating): 1");
      expect(terse.out).toContain("3 actionable issue(s) found");

      const loud = runCaptured(() => runSync(root, { verbose: true }));
      expect(loud.exit).toBe(1);
      expect(loud.out).toContain(
        `TASK-NOHASH: suggested hash=${iNoHash} (git="TASK-NOHASH: needs hash")`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("more than ten missing-hash suggestions truncate unless --verbose", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const entries: Record<string, IndexEntry> = {};
      for (let i = 1; i <= 11; i++) {
        const n = String(i).padStart(2, "0");
        const title = `TASK-MH-${n}: missing hash ${n}`;
        const hash = createIssue(root, title);
        writeTicket({
          root: root,
          filename: `TASK-MH-${n}.md`,
          title: `missing hash ${n}`,
          spec: { epic: "EPIC-1" },
        });
        entries[`TASK-MH-${n}`] = indexEntry({
          extid: `TASK-MH-${n}`,
          title: `missing hash ${n}`,
          hash: "pending",
          source: `.plan/tickets/TASK-MH-${n}.md`,
        });
        expect(hash).toMatch(/^[0-9a-f]{7}$/);
      }
      writeIndex({ root: root, entries: entries });

      const terse = runCaptured(() => runSync(root, {}));
      expect(terse.exit).toBe(0);
      expect(terse.out).toContain("Missing hashes (could be linked): 11");
      expect(terse.out).toContain("... and 1 more");
      expect(terse.out).toContain("Index is in sync (22 advisory)");

      const loud = runCaptured(() => runSync(root, { verbose: true }));
      expect(loud.exit).toBe(0);
      expect(loud.out).toContain("suggested hash=");
      expect(loud.out).toContain("git=\"TASK-MH-11: missing hash 11\"");
      expect(loud.out).not.toContain("... and 1 more");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix backfills, links, and adopts, then reports the remaining advisory", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iHash = createIssue(root, "TASK-FIXHASH: fix hash");
      const iStatus = createIssue(root, "TASK-FIXSTATUS: fix status");
      closeIssue(root, iStatus);
      const iLink = createIssue(root, "TASK-FIXLINK: fix link");
      const iAdopt = createIssue(root, "TASK-FIXORPHAN: adopt me");
      const iFallback = createIssue(root, "FIX-other: fallback ticket");
      const iClosedRef = createIssue(root, "FIX-closedref: closed reference");
      closeIssue(root, iClosedRef);

      writeTicket({
        root: root,
        filename: "TASK-FIXHASH.md",
        title: "fix hash",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXSTATUS.md",
        title: "fix status",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXLINK.md",
        title: "fix link",
        spec: { epic: "EPIC-1", issue: "abc1234" },
      });
      writeTicket({
        root: root,
        filename: "TASK-NOSTATUS.md",
        title: "no status",
        spec: { status: "done", epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXORPHAN.md",
        title: "adopt me",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXORPHAN-PENDING.md",
        title: "pending orphan",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXORPHAN-FALLBACK.md",
        title: "fallback ticket",
        spec: {
          epic: "EPIC-1",
          issue: iFallback,
        },
      });
      writeTicket({
        root: root,
        filename: "TASK-FIXORPHAN-CLOSEDREF.md",
        title: "closed ref",
        spec: {
          epic: "EPIC-1",
          issue: iClosedRef,
        },
      });

      writeIndex({
        root: root,
        entries: {
          "TASK-FIXHASH": indexEntry({
            extid: "TASK-FIXHASH",
            title: "fix hash",
            hash: "pending",
            source: ".plan/tickets/TASK-FIXHASH.md",
          }),
          "TASK-FIXSTATUS": indexEntry({
            extid: "TASK-FIXSTATUS",
            title: "fix status",
            hash: iStatus,
            status: "open",
            source: ".plan/tickets/TASK-FIXSTATUS.md",
          }),
          "TASK-FIXLINK": indexEntry({
            extid: "TASK-FIXLINK",
            title: "fix link",
            hash: "pending",
            source: ".plan/tickets/TASK-FIXLINK.md",
          }),
          "TASK-NOSTATUS": indexEntry({
            extid: "TASK-NOSTATUS",
            title: "no status",
            hash: "pending",
            source: ".plan/tickets/TASK-NOSTATUS.md",
          }),
        },
      });

      const summaries: SyncSummary[] = [];
      const { exit, out } = runCaptured(() =>
        runSync(root, { fix: true, onSummary: (s) => summaries.push(s) })
      );

      expect(exit).toBe(0);
      expect(out).toContain("🔧 Applying fixes...");
      expect(out).toContain("Changes:");
      expect(out).toContain(`Wrote ${join(root, ".plan/tickets/index.json")}`);
      expect(out).toContain(`TASK-FIXHASH: added hash ${iHash}`);
      expect(out).toContain("TASK-FIXSTATUS: status open → done");
      expect(out).toContain(`TASK-FIXLINK: added git_issue = ${iLink}`);
      expect(out).toContain("TASK-NOSTATUS: backfilled status (was undefined) → \"done\"");
      expect(out).toContain("TASK-FIXORPHAN: added to index (from orphan file)");
      // The leftovers are advisory: the FIX-other orphan issue is claimed by
      // the adopted fallback ticket, and the report now also itemizes the
      // plan-only .md files (importable) and the stale abc1234 ref (dangling).
      expect(out).toContain("Index is in sync (5 advisory remaining)");

      const fixed = readIndex(root);
      expect(Object.keys(fixed)).toEqual([...Object.keys(fixed)].sort());
      expect(fixed["TASK-FIXHASH"]).toMatchObject({ hash: iHash, git_issue: iHash });
      expect(fixed["TASK-FIXSTATUS"]).toMatchObject({ status: "done", git_issue: iStatus });
      expect(fixed["TASK-FIXLINK"]).toMatchObject({ hash: "pending", git_issue: iLink });
      expect(fixed["TASK-NOSTATUS"]?.status).toBe("done");

      expect(fixed["TASK-FIXORPHAN"]).toMatchObject({
        hash: iAdopt,
        git_issue: iAdopt,
        source: ".plan/tickets/TASK-FIXORPHAN.md",
        title: "adopt me",
      });
      expect(fixed["TASK-FIXORPHAN-PENDING"]?.hash).toBe("pending");
      expect(fixed["TASK-FIXORPHAN-PENDING"]?.git_issue).toBeUndefined();
      expect(fixed["TASK-FIXORPHAN-FALLBACK"]?.hash).toBe(iFallback);
      expect(fixed["TASK-FIXORPHAN-CLOSEDREF"]?.hash).toBe("pending");
      expect(fixed["TASK-FIXORPHAN-CLOSEDREF"]?.git_issue).toBeUndefined();

      expect(summaries).toHaveLength(1);
      expect(summaries[0]!.tickets).toBe(8);
      expect(summaries[0]!.issuesRemaining).toBe(0);
      // 4 plan-only .md files (importable) + the stale abc1234 ref (dangling).
      expect(summaries[0]!.advisoryRemaining).toBe(5);
      expect(summaries[0]!.fixesApplied).toBeGreaterThan(0);
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix closes a stale open issue and re-checks against the pre-fix snapshot", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iClose = createIssue(root, "TASK-FIXCLOSE: fix close");
      writeTicket({
        root: root,
        filename: "TASK-FIXCLOSE.md",
        title: "fix close",
        spec: { status: "done", epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-FIXCLOSE": indexEntry({
            extid: "TASK-FIXCLOSE",
            title: "fix close",
            hash: iClose,
            git_issue: iClose,
            status: "done",
            source: ".plan/tickets/TASK-FIXCLOSE.md",
          }),
        },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      // The close really happened; the post-fix summary re-reads the
      // registry, so the resolved ticket no longer counts as stale.
      expect(exit).toBe(0);
      expect(out).toContain(`TASK-FIXCLOSE: closed git issue ${iClose}`);
      expect(out).toContain("Index is in sync");
      expect(issueState(root, iClose)).toBe("closed");
      expect(readIndex(root)["TASK-FIXCLOSE"]).toMatchObject({
        hash: iClose,
        git_issue: iClose,
      });
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix relinks an index hash that points at a closed issue to its open duplicate", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iOld = createIssue(root, "TASK-RELINK: relink me");
      closeIssue(root, iOld);
      const iNew = createIssue(root, "TASK-RELINK: relink me again");

      writeTicket({
        root: root,
        filename: "TASK-RELINK.md",
        title: "relink me",
        spec: { status: "done", epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-RELINK": indexEntry({
            extid: "TASK-RELINK",
            title: "relink me",
            hash: iOld,
            git_issue: iNew,
            status: "done",
            source: ".plan/tickets/TASK-RELINK.md",
          }),
        },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(out).toContain(`TASK-RELINK: relinked closed ${iOld} → open ${iNew}`);
      expect(readIndex(root)["TASK-RELINK"]).toMatchObject({ hash: iNew, git_issue: iNew });
      expect(issueState(root, iOld)).toBe("closed");

      // The relink target was reported stale and closed in the same pass;
      // the summary re-reads the registry, so the fixed state exits 0.
      expect(exit).toBe(0);
      expect(out).toContain(`TASK-RELINK: closed git issue ${iNew}`);
      expect(issueState(root, iNew)).toBe("closed");
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix resolves placeholder hashes and rewrites the .md reference", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const p1 = createIssue(root, "TASK-PH1: placeholder one");
      const p2 = createIssue(root, "TASK-PH2: placeholder two");

      writeTicket({
        root: root,
        filename: "TASK-PH1.md",
        title: "placeholder one",
        spec: { epic: "EPIC-1" },
      });
      writeTicket({
        root: root,
        filename: "TASK-PH2.md",
        title: "placeholder two",
        spec: {
          epic: "EPIC-1",
          issue: "abc1234",
        },
      });
      writeTicket({
        root: root,
        filename: "TASK-PH3.md",
        title: "placeholder three",
        spec: { epic: "EPIC-1" },
      });

      writeIndex({
        root: root,
        entries: {
          "TASK-PH1": indexEntry({
            extid: "TASK-PH1",
            title: "placeholder one",
            hash: "zzzzzzz",
            source: ".plan/tickets/TASK-PH1.md",
          }),
          "TASK-PH2": indexEntry({
            extid: "TASK-PH2",
            title: "placeholder two",
            hash: "qqqqqqq",
            source: ".plan/tickets/TASK-PH2.md",
          }),
          "TASK-PH3": indexEntry({
            extid: "TASK-PH3",
            title: "placeholder three",
            hash: "wwwwwww",
            source: ".plan/tickets/TASK-PH3.md",
          }),
        },
      });

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(0);
      expect(out).toContain(`TASK-PH1: replaced placeholder zzzzzzz → ${p1}`);
      expect(out).toContain(`TASK-PH2: replaced placeholder qqqqqqq → ${p2}`);
      expect(out).toContain("TASK-PH1: linked .md to git issue");
      expect(out).toContain(
        "TASK-PH3: SKIPPED placeholder fix — no matching git issue (orphan left in place)",
      );

      const fixed = readIndex(root);
      expect(fixed["TASK-PH1"]).toMatchObject({ hash: p1, git_issue: p1 });
      expect(fixed["TASK-PH2"]).toMatchObject({ hash: p2, git_issue: p2 });
      expect(fixed["TASK-PH3"]?.hash).toBe("wwwwwww");

      // PH1 had no reference → appended; PH2's stale ref was replaced.
      const ph1 = readFileSync(join(root, ".plan/tickets/TASK-PH1.md"), "utf8");
      expect(ph1).toContain(`git issue: ${p1}`);
      const ph2 = readFileSync(join(root, ".plan/tickets/TASK-PH2.md"), "utf8");
      expect(ph2).toContain(`git issue: ${p2}`);
      expect(ph2).not.toContain("abc1234");
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix relocates a phantom source found under a custom tickets path", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-GHOST1.md",
        title: "ghost one",
        spec: { epic: "EPIC-1" },
        ticketsPath: ".plan/tix",
      });
      // Second phantom resolves only at the lowercase-name pattern.
      writeTicket({
        root: root,
        filename: "task-ghost2.md",
        title: "ghost two",
        spec: { epic: "EPIC-1" },
        ticketsPath: ".plan/tix",
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-GHOST1": indexEntry({
            extid: "TASK-GHOST1",
            title: "ghost one",
            source: ".plan/tickets/old-place.md",
          }),
          "TASK-GHOST2": indexEntry({
            extid: "TASK-GHOST2",
            title: "ghost two",
            source: ".plan/tickets/old-place-2.md",
          }),
        },
        ticketsPath: ".plan/tix",
      });

      const { exit, out } = runCaptured(() =>
        runSync(root, { fix: true, ticketsPath: ".plan/tix" })
      );

      // The relocated sources now point at the actual tickets dir and DO
      // resolve on the next pass — exit is clean. The pre-fix behaviour
      // was exit=1 because the source was rewritten to `.plan/tickets/`
      // (the literal string), so it could never resolve under `.plan/tix/`.
      expect(exit).toBe(0);
      expect(out).toContain("TASK-GHOST1: fixed source path to .plan/tix/TASK-GHOST1.md");
      expect(out).toContain("TASK-GHOST2: fixed source path to .plan/tix/task-ghost2.md");
      expect(out).toContain("Index is in sync");
      const relocated = readIndex(root, ".plan/tix");
      // The relocated source paths use the actual tickets dir passed via
      // `ticketsPath` (not the literal `.plan/tickets/` string) — this is
      // the bug fix that accompanies the cross-dir phantom search
      // (TASK-plan-index-orphan-phantom-cleanup).
      expect(relocated["TASK-GHOST1"]?.source).toBe(".plan/tix/TASK-GHOST1.md");
      expect(relocated["TASK-GHOST2"]?.source).toBe(".plan/tix/task-ghost2.md");
      expect(residue(root, ".plan/tix")).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix never writes an out-of-repo source when ticketsPath escapes the repo", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const outside = join(dir, "outside-tickets");
      mkdirSync(outside, { recursive: true });
      writeFileSync(
        join(outside, "TASK-OUT.md"),
        "# TASK-OUT: outside\n\n**Status:** open\n**Epic:** EPIC-1\n",
      );
      writeIndex({
        root: root,
        entries: {
          "TASK-OUT": indexEntry({
            extid: "TASK-OUT",
            title: "outside",
            status: "open",
            source: "", // managed (empty) but the dir escapes the repo
          }),
        },
        ticketsPath: "../outside-tickets",
      });

      const { exit } = runCaptured(() =>
        runSync(root, { fix: true, ticketsPath: "../outside-tickets" })
      );

      // The file exists at the out-of-repo candidate path, but relative()
      // would yield `../outside-tickets/...` — relocation must refuse and
      // leave the phantom actionable for manual handling.
      const idx = readIndex(root, "../outside-tickets");
      expect(idx["TASK-OUT"]?.source).toBe("");
      expect(exit).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix refuses while a live lock is held", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-LOCKED.md",
        title: "locked orphan",
        spec: { epic: "EPIC-1" },
      });
      const lock = join(root, ".plan/tickets/.index-sync.lock");
      mkdirSync(lock, { recursive: true });
      writeFileSync(join(lock, "owner.pid"), `${process.pid}\n`);

      const summaries: SyncSummary[] = [];
      const { exit, out } = runCaptured(() =>
        runSync(root, { fix: true, onSummary: (s) => summaries.push(s) })
      );

      expect(exit).toBe(1);
      expect(summaries).toEqual([]);
      expect(out).toContain(`Another index sync is in progress (lock: ${lock}).`);
      expect(existsSync(join(lock, "owner.pid"))).toBe(true);
      expect(existsSync(join(root, ".plan/tickets/index.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix reclaims a lock whose owner pid is unreadable", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-STALE-LOCK.md",
        title: "stale lock orphan",
        spec: { epic: "EPIC-1" },
      });
      const lock = join(root, ".plan/tickets/.index-sync.lock");
      mkdirSync(lock, { recursive: true });
      writeFileSync(join(lock, "owner.pid"), "not-a-pid\n");

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(0);
      expect(out).toContain("Removed stale index-sync lock left by a dead process");
      expect(readIndex(root)["TASK-STALE-LOCK"]?.hash).toBe("pending");
      expect(existsSync(lock)).toBe(false);
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix holds a FRESH pid-less lock, then reclaims it once aged", () => {
    // A lock with no owner.pid may be mid-creation (mkdir → writeFileSync
    // window) — a fresh one is treated as held; an aged one is stale.
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-EMPTY-LOCK.md",
        title: "empty lock orphan",
        spec: { epic: "EPIC-1" },
      });
      const lock = join(root, ".plan/tickets/.index-sync.lock");
      mkdirSync(lock, { recursive: true });

      const held = runCaptured(() => runSync(root, { fix: true }));
      expect(held.exit).toBe(1);
      expect(held.out).toContain(`Another index sync is in progress (lock: ${lock}).`);
      expect(existsSync(lock)).toBe(true);

      // Age the lock past the freshness grace and rerun — reclaimed.
      const aged = new Date(Date.now() - 10_000);
      utimesSync(lock, aged, aged);
      const reclaimed = runCaptured(() => runSync(root, { fix: true }));
      expect(reclaimed.exit).toBe(0);
      expect(reclaimed.out).toContain("Removed stale index-sync lock left by a dead process");
      expect(existsSync(lock)).toBe(false);
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--fix reclaims a lock whose owner pid is dead", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-DEAD-LOCK.md",
        title: "dead lock orphan",
        spec: { epic: "EPIC-1" },
      });
      const lock = join(root, ".plan/tickets/.index-sync.lock");
      mkdirSync(lock, { recursive: true });
      // pid_max + 1 can never be a live process.
      let deadPid = 4_194_305;
      try {
        deadPid = Number(readFileSync("/proc/sys/kernel/pid_max", "utf8").trim()) + 1;
      } catch {
        // non-Linux: keep the Linux default bound
      }
      writeFileSync(join(lock, "owner.pid"), `${deadPid}\n`);

      const { exit, out } = runCaptured(() => runSync(root, { fix: true }));

      expect(exit).toBe(0);
      expect(out).toContain("Removed stale index-sync lock left by a dead process");
      expect(existsSync(lock)).toBe(false);
      expect(residue(root)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("diffBase scopes reconciliation to files changed vs the ref", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      // Out-of-scope drift: ticket committed at base, registry issue closed
      // afterwards (repo-global state), index still says In Progress.
      const iGhost = createIssue(root, "TASK-GHOST: ghost drift");
      writeTicket({
        root: root,
        filename: "TASK-GHOST.md",
        title: "ghost drift",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-GHOST": indexEntry({
            extid: "TASK-GHOST",
            title: "ghost drift",
            hash: iGhost,
            status: "In Progress",
            source: ".plan/tickets/TASK-GHOST.md",
          }),
        },
      });
      // -f: ambient user gitignore (e.g. `.*/`) must not hide .plan/ fixtures.
      gitOut(root, "add", "-f", "-A");
      gitOut(root, "commit", "-q", "-m", "ghost ticket");
      const base = gitOut(root, "rev-parse", "HEAD").trim();

      // In-scope ticket added after base: registry issue still open, index
      // In Progress → no mismatch, so the scoped run is fully green.
      const iFresh = createIssue(root, "TASK-FRESH: fresh ticket");
      writeTicket({
        root: root,
        filename: "TASK-FRESH.md",
        title: "fresh ticket",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-GHOST": indexEntry({
            extid: "TASK-GHOST",
            title: "ghost drift",
            hash: iGhost,
            status: "In Progress",
            source: ".plan/tickets/TASK-GHOST.md",
          }),
          "TASK-FRESH": indexEntry({
            extid: "TASK-FRESH",
            title: "fresh ticket",
            hash: iFresh,
            status: "In Progress",
            source: ".plan/tickets/TASK-FRESH.md",
          }),
        },
      });
      gitOut(root, "add", "-f", "-A");
      gitOut(root, "commit", "-q", "-m", "fresh ticket");
      // Sibling session closes GHOST's issue — repo-global registry state,
      // invisible to THIS tree's committed .plan copy.
      closeIssue(root, iGhost);

      // Scope = {TASK-FRESH}: TASK-GHOST's sibling-session drift must not
      // render nor gate the exit code.
      const scoped = runCaptured(() => runSync(root, { diffBase: base }));
      expect(scoped.exit).toBe(0);
      expect(listedRows(scoped.out, "TASK-GHOST:")).toEqual([]);
      expect(scoped.out).not.toContain("Status mismatches");

      // Same drift class on the in-scope ticket → still gates.
      closeIssue(root, iFresh);
      const freshDrift = runCaptured(() => runSync(root, { diffBase: base }));
      expect(freshDrift.exit).toBe(1);
      expect(freshDrift.out).toContain("Status mismatches: 1");
      expect(freshDrift.out).toContain("TASK-FRESH: index=in_progress vs git=done");
      expect(listedRows(freshDrift.out, "TASK-GHOST:")).toEqual([]);

      // Diff base before both plan files existed → full scan → both drifts.
      const seed = gitOut(root, "rev-parse", "HEAD~2").trim();
      const global = runCaptured(() => runSync(root, { diffBase: seed }));
      expect(global.exit).toBe(1);
      expect(global.out).toContain("Status mismatches: 2");
      expect(global.out).toContain("TASK-GHOST: index=in_progress vs git=done");

      // Unreadable diff base fails closed — never a silent full scan.
      const badRef = runCaptured(() => runSync(root, { diffBase: "no-such-ref" }));
      expect(badRef.exit).toBe(1);
      expect(badRef.out).toContain("no-such-ref");
      expect(badRef.out).not.toContain("Status mismatches");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("diffBase scopes --fix: the backfill pass never touches out-of-scope entries", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      // Out-of-scope: committed at base; its index status is undefined so an
      // unscoped --fix would backfill it — it must stay untouched scoped.
      const iGhost = createIssue(root, "TASK-GHOST: ghost backfill");
      writeTicket({
        root: root,
        filename: "TASK-GHOST.md",
        title: "ghost backfill",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-GHOST": indexEntry({
            extid: "TASK-GHOST",
            title: "ghost backfill",
            hash: iGhost,
            source: ".plan/tickets/TASK-GHOST.md",
          }),
        },
      });
      // -f: ambient user gitignore (e.g. `.*/`) must not hide .plan/ fixtures.
      gitOut(root, "add", "-f", "-A");
      gitOut(root, "commit", "-q", "-m", "ghost ticket");
      const base = gitOut(root, "rev-parse", "HEAD").trim();

      // In-scope: added after base, index status also undefined.
      const iFresh = createIssue(root, "TASK-FRESH: fresh backfill");
      writeTicket({
        root: root,
        filename: "TASK-FRESH.md",
        title: "fresh backfill",
        spec: { epic: "EPIC-1" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-GHOST": indexEntry({
            extid: "TASK-GHOST",
            title: "ghost backfill",
            hash: iGhost,
            source: ".plan/tickets/TASK-GHOST.md",
          }),
          "TASK-FRESH": indexEntry({
            extid: "TASK-FRESH",
            title: "fresh backfill",
            hash: iFresh,
            source: ".plan/tickets/TASK-FRESH.md",
          }),
        },
      });
      gitOut(root, "add", "-f", "-A");
      gitOut(root, "commit", "-q", "-m", "fresh ticket");

      // Scoped --fix backfills ONLY the in-scope entry.
      const scoped = runCaptured(() => runSync(root, { fix: true, diffBase: base }));
      expect(scoped.exit).toBe(0);
      expect(scoped.out).toContain("TASK-FRESH: backfilled status");
      expect(scoped.out).not.toContain("TASK-GHOST: backfilled status");
      expect(readIndex(root)["TASK-FRESH"]?.status).toBeDefined();
      expect(readIndex(root)["TASK-GHOST"]?.status).toBeUndefined();

      // Unscoped --fix still backfills the rest (trigger stays live).
      const full = runCaptured(() => runSync(root, { fix: true }));
      expect(full.exit).toBe(0);
      expect(full.out).toContain("TASK-GHOST: backfilled status");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runSync Linear-Id provenance", () => {
  test("Linear-Id is reported, adopted, and preserved on --fix", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const issue = createIssue(root, "TASK-LINPROV: linear provenance");
      writeTicket({
        root,
        filename: "TASK-LINPROV.md",
        title: "linear provenance",
        spec: { issue, linearId: "ENG-1" },
      });
      writeIndex({ root, entries: {} });

      const dry = runCaptured(() => runSync(root));
      expect(dry.out).toContain("TASK-LINPROV: Linear-Id ENG-1");
      expect(dry.out).toContain("not a git issue ref");

      const adopt = runCaptured(() => runSync(root, { fix: true }));
      expect(adopt.exit).toBe(0);
      expect(readIndex(root)["TASK-LINPROV"]?.linearId).toBe("ENG-1");

      writeTicket({
        root,
        filename: "TASK-LINPROV.md",
        title: "linear provenance",
        spec: { issue, linearId: "ENG-2" },
      });
      const fix = runCaptured(() => runSync(root, { fix: true }));
      expect(fix.out).toContain("TASK-LINPROV: linearId updated from frontmatter");
      expect(readIndex(root)["TASK-LINPROV"]?.linearId).toBe("ENG-2");
      const again = runCaptured(() => runSync(root, { fix: true }));
      expect(again.out).not.toContain("linearId updated from frontmatter");

      writeTicket({
        root,
        filename: "TASK-LINPROV.md",
        title: "linear provenance",
        spec: { issue },
      });
      expect(runCaptured(() => runSync(root, { fix: true })).exit).toBe(0);
      expect(readIndex(root)["TASK-LINPROV"]?.linearId).toBeUndefined();
      const absent = runCaptured(() => runSync(root));
      expect(absent.out).not.toContain("Linear-Id provenance");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runSync re-reads frontmatter for existing index entries", () => {
  test("edited Tags/Epic on an indexed ticket land in the index on --fix", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iA = createIssue(root, "TASK-FMEDIT: frontmatter drift");
      writeTicket({
        root: root,
        filename: "TASK-FMEDIT.md",
        title: "frontmatter drift",
        spec: {
          epic: "EPIC-BEFORE",
          tags: "before-tag",
          issue: iA,
        },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-FMEDIT": indexEntry({
            extid: "TASK-FMEDIT",
            title: "frontmatter drift",
            hash: iA,
            epic: "EPIC-BEFORE",
            tags: ["before-tag"],
            source: ".plan/tickets/TASK-FMEDIT.md",
          }),
        },
      });
      expect(readIndex(root)["TASK-FMEDIT"]?.epic).toBe("EPIC-BEFORE");
      expect(readIndex(root)["TASK-FMEDIT"]?.tags).toEqual(["before-tag"]);

      // Edit the frontmatter of the ALREADY-INDEXED ticket.
      writeTicket({
        root: root,
        filename: "TASK-FMEDIT.md",
        title: "frontmatter drift",
        spec: {
          epic: "EPIC-AFTER",
          tags: "after-tag-a, after-tag-b",
          issue: iA,
        },
      });

      const run = runCaptured(() => runSync(root, { fix: true }));
      expect(run.exit).toBe(0);
      expect(run.out).toContain("TASK-FMEDIT: epic updated from frontmatter");
      expect(run.out).toContain("TASK-FMEDIT: tags updated from frontmatter");
      expect(readIndex(root)["TASK-FMEDIT"]?.epic).toBe("EPIC-AFTER");
      expect(readIndex(root)["TASK-FMEDIT"]?.tags).toEqual(["after-tag-a", "after-tag-b"]);

      // Idempotent: a second sync is a no-op (no spurious fix lines).
      const again = runCaptured(() => runSync(root, { fix: true }));
      expect(again.out).not.toContain("updated from frontmatter");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("edited Project on an indexed ticket lands in the index on --fix", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iA = createIssue(root, "TASK-PROJEDIT: project drift");
      writeTicket({
        root: root,
        filename: "TASK-PROJEDIT.md",
        title: "project drift",
        spec: {
          project: "before-project",
          issue: iA,
        },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-PROJEDIT": indexEntry({
            extid: "TASK-PROJEDIT",
            title: "project drift",
            hash: iA,
            project: "before-project",
            source: ".plan/tickets/TASK-PROJEDIT.md",
          }),
        },
      });
      // Edit the Project line of the ALREADY-INDEXED ticket.
      writeTicket({
        root: root,
        filename: "TASK-PROJEDIT.md",
        title: "project drift",
        spec: {
          project: "after-project",
          issue: iA,
        },
      });
      const run = runCaptured(() => runSync(root, { fix: true }));
      expect(run.exit).toBe(0);
      expect(run.out).toContain("TASK-PROJEDIT: project updated from frontmatter");
      expect(readIndex(root)["TASK-PROJEDIT"]?.project).toBe("after-project");
      // Idempotent second pass.
      const again = runCaptured(() => runSync(root, { fix: true }));
      expect(again.out).not.toContain("updated from frontmatter");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a pre-project index entry is backfilled from the .md Project on --fix", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      const iA = createIssue(root, "TASK-PROJBACK: project backfill");
      writeTicket({
        root: root,
        filename: "TASK-PROJBACK.md",
        title: "project backfill",
        spec: {
          project: "loop-lore",
          issue: iA,
        },
      });
      // Old-shape entry: written before `project` existed — no project key.
      writeIndex({
        root: root,
        entries: {
          "TASK-PROJBACK": indexEntry({
            extid: "TASK-PROJBACK",
            title: "project backfill",
            hash: iA,
            source: ".plan/tickets/TASK-PROJBACK.md",
          }),
        },
      });
      const run = runCaptured(() => runSync(root, { fix: true }));
      expect(run.exit).toBe(0);
      expect(run.out).toContain("TASK-PROJBACK: project updated from frontmatter");
      expect(readIndex(root)["TASK-PROJBACK"]?.project).toBe("loop-lore");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("drift alone (no other category) still triggers the fix branch", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      writeTicket({
        root: root,
        filename: "TASK-DRIFTONLY.md",
        title: "drift only",
        spec: { tags: "solo" },
      });
      writeIndex({
        root: root,
        entries: {
          "TASK-DRIFTONLY": indexEntry({
            extid: "TASK-DRIFTONLY",
            title: "drift only",
            epic: "",
            tags: [],
            source: ".plan/tickets/TASK-DRIFTONLY.md",
          }),
        },
      });
      const run = runCaptured(() => runSync(root, { fix: true }));
      expect(run.exit).toBe(0);
      expect(run.out).toContain("TASK-DRIFTONLY: tags updated from frontmatter");
      expect(readIndex(root)["TASK-DRIFTONLY"]?.tags).toEqual(["solo"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("linked worktree: drift fix is computed but the write is deferred, exit 0", () => {
    const dir = tempDir();
    try {
      const root = makeRepo(dir);
      gitOut(root, "worktree", "add", "-b", "feature/wt-drift", join(dir, "wt"), "HEAD");
      const wt = join(dir, "wt");
      // Written AFTER `worktree add`, untracked: a committed index.json would
      // be checked out into the worktree (target branch stays canonical).
      writeTicket({
        root: wt,
        filename: "TASK-WTDRIFT.md",
        title: "worktree drift",
        spec: { tags: "wt-after" },
      });
      writeIndex({
        root: wt,
        entries: {
          "TASK-WTDRIFT": indexEntry({
            extid: "TASK-WTDRIFT",
            title: "worktree drift",
            epic: "",
            tags: [],
            source: ".plan/tickets/TASK-WTDRIFT.md",
          }),
        },
      });
      const preBytes = indexBytes(wt);

      const run = runCaptured(() => runSync(wt, { fix: true }));
      expect(run.exit).toBe(0);
      expect(run.out).toContain("TASK-WTDRIFT: tags updated from frontmatter");
      expect(run.out).toContain("index write deferred");
      // The fixture index (stale tags) is left byte-identical — the write is
      // deferred to post-merge regeneration on the target branch.
      expect(indexBytes(wt)).toBe(preBytes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
