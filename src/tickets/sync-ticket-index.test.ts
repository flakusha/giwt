// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Tests for src/tickets/sync-ticket.ts and src/tickets/sync-index.ts —
 * pure reconciliation logic + ticket .md parsing for .plan/tickets/index.json.
 * Covers gitObjectExists, normalizeStatus, parseTicketFile, and reconcile's
 * phantom/hash/orphan/unbound-to-epic classification.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchRoot } from "../utils/scratch-tmp";
import { parseTicketFile } from "./sync-index";
import { batchCommitObjectExists } from "./sync-reconcile";
import {
  type GitIssue,
  gitObjectExists,
  type IndexEntry,
  normalizeStatus,
  reconcile,
} from "./sync-ticket";

/** Fresh sync-ticket fixture root per test. Removed in the file-level
 *  afterEach — even a failed test cannot leak its fixture into /tmp. */
const tempRoots: string[] = [];
afterEach(() => {
  for (const r of tempRoots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(scratchRoot(), "sync-ticket-"));
  tempRoots.push(root);
  mkdirSync(join(root, ".plan/tickets"), { recursive: true });
  mkdirSync(join(root, ".plan/epics"), { recursive: true });
  return root;
}

function entry(overrides: Partial<IndexEntry>): IndexEntry {
  return {
    hash: "pending",
    extid: "TASK-X",
    type: "TASK",
    title: "Some task",
    label: "task",
    priority: "medium",
    epic: "",
    project: "",
    tags: [],
    source: "",
    ...overrides,
  };
}

// ── gitObjectExists ────────────────────────────────────────────

describe("gitObjectExists", () => {
  test("false for placeholder/non-hex junk", () => {
    expect(gitObjectExists("123456789")).toBe(false);
    expect(gitObjectExists("zzzzzzz")).toBe(false);
    expect(gitObjectExists("")).toBe(false);
  });

  test("true for a real commit hash", async () => {
    // HEAD always resolves in this repo; its short hash is a valid commit.
    const realHash = (await Bun.$`git rev-parse --short HEAD`.text()).trim();
    expect(gitObjectExists(realHash)).toBe(true);
    // A plausible-length all-hex string that is not a real object is false.
    expect(gitObjectExists("abcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabca")).toBe(
      false,
    );
  });
});

// ── batchCommitObjectExists ────────────────────────────────────

describe("batchCommitObjectExists", () => {
  /** Tiny throwaway repo so the batch spawn runs against a real object
   *  store (makeRoot() is not a git repo). Cleaned by the file afterEach. */
  function makeRepo(): string {
    const root = makeRoot();
    const git = (args: string[], input?: string): string => {
      const proc = Bun.spawnSync(["git", ...args], {
        cwd: root,
        stdin: input === undefined ? "ignore" : new TextEncoder().encode(input),
        stdout: "pipe",
        stderr: "pipe",
      });
      if (proc.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString()}`);
      }
      return proc.stdout.toString().trim();
    };
    git(["init", "-q"]);
    git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-qm", "seed"]);
    return root;
  }

  test("commit true; blob/missing false; junk refs are pre-filtered", () => {
    const root = makeRepo();
    const commit = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stdout: "pipe" })
      .stdout.toString().trim();
    const blob = Bun.spawnSync(["git", "hash-object", "-w", "--stdin"], {
      cwd: root,
      stdin: new TextEncoder().encode("not a commit"),
      stdout: "pipe",
    }).stdout.toString().trim();
    const missing = "a".repeat(40);

    const verdicts = batchCommitObjectExists(root, [commit, blob, missing, "zzzzzzz", ""]);
    expect(verdicts.get(commit)).toBe(true);
    expect(verdicts.get(blob)).toBe(false);
    expect(verdicts.get(missing)).toBe(false);
    // Non-hex refs never enter the batch (gitObjectExists semantics: false
    // via the per-ref fallback).
    expect(verdicts.has("zzzzzzz")).toBe(false);
    expect(verdicts.has("")).toBe(false);
  });

  test("reconcile classification is unchanged: commit accepted, blob/junk placeholder", () => {
    const root = makeRepo();
    const commit = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stdout: "pipe" })
      .stdout.toString().trim();
    const blob = Bun.spawnSync(["git", "hash-object", "-w", "--stdin"], {
      cwd: root,
      stdin: new TextEncoder().encode("x"),
      stdout: "pipe",
    }).stdout.toString().trim();

    const report = reconcile(
      [],
      new Map(),
      {
        "TASK-SHIPPED": entry({ hash: "pending", commitHash: commit }),
        "TASK-BLOB": entry({ hash: "123456789", commitHash: blob }),
        "TASK-COMMIT": entry({ hash: commit }),
        "TASK-JUNK": entry({ hash: "123456789" }),
      },
      false,
      root,
    );
    expect(report.placeholderHashes.map((p) => p.extid)).toEqual(["TASK-BLOB", "TASK-JUNK"]);
    expect(report.hashMismatches).toEqual([]);
  });
});

// ── normalizeStatus ────────────────────────────────────────────

describe("normalizeStatus", () => {
  test("maps done/closed/complete synonyms", () => {
    expect(normalizeStatus("Done")).toBe("done");
    expect(normalizeStatus("✅ Complete")).toBe("done");
    expect(normalizeStatus("closed")).toBe("done");
  });

  test("maps progress/open/draft", () => {
    expect(normalizeStatus("In Progress")).toBe("in_progress");
    expect(normalizeStatus("open")).toBe("open");
    expect(normalizeStatus("Draft")).toBe("draft");
  });

  test("passes unknown through unchanged", () => {
    expect(normalizeStatus("Weird")).toBe("Weird");
  });

  // Loop-lore drift patterns observed in .plan/tickets/index.json
  // (27010 entries; high-frequency drift documented in
  // tooling-plan-validate-integration). Each pattern must normalize to a
  // canonical 5-state value so reconciliation against git-issue status
  // does not produce spurious statusMismatches.

  describe("loop-lore resolved-class drift", () => {
    test("emoji-prefixed Resolved/Fixed/Implemented/Finished", () => {
      expect(normalizeStatus("✅ Resolved")).toBe("done");
      expect(normalizeStatus("✅ Fixed (fix-x @ abc1234)")).toBe("done");
      expect(normalizeStatus("✅ Implemented")).toBe("done");
      expect(normalizeStatus("✅ Finished (2026-09-10)")).toBe("done");
    });

    test("resolved/fixed with trailing commit annotation", () => {
      expect(normalizeStatus("Resolved 2026-08-25 — fix in commit abc")).toBe("done");
      expect(normalizeStatus("Implemented (commit ed1844be+3)")).toBe("done");
    });

    test("fixed-in-worktree (loop-lore convention)", () => {
      expect(normalizeStatus("fixed-in-worktree")).toBe("done");
    });
  });

  describe("loop-lore in-progress-class drift", () => {
    test("emoji-prefixed Partial/Partially Built", () => {
      expect(normalizeStatus("🟡 Partial")).toBe("in_progress");
      expect(normalizeStatus("🟡 Partially Built")).toBe("in_progress");
      expect(normalizeStatus("🟡 Partially Implemented")).toBe("in_progress");
    });

    test("emoji-prefixed with trailing annotation", () => {
      expect(normalizeStatus("🟢 Partial (adopted in `adopt-bun-features`)"))
        .toBe("in_progress");
      expect(
        normalizeStatus(
          "🟡 Foundation + Phases A–D shipped (commit 10b203b4); remainder in 4 child tickets",
        ),
      )
        .toBe("in_progress");
    });
  });

  describe("loop-lore open-class drift", () => {
    test("emoji-prefixed Open variants", () => {
      expect(normalizeStatus("⬜ Open")).toBe("open");
      expect(normalizeStatus("🟡 Open")).toBe("open");
      expect(normalizeStatus("⬜ Open — follow-up for a future session")).toBe("open");
    });

    test("deferred / todo / research-needed / follow-up", () => {
      expect(normalizeStatus("⬜ Deferred to v2")).toBe("open");
      expect(normalizeStatus("⬜ Todo")).toBe("open");
      expect(normalizeStatus("⬜ Research Needed")).toBe("open");
    });

    test("not-yet-implemented (loop-lore convention)", () => {
      expect(normalizeStatus("not-yet-implemented")).toBe("open");
    });

    test("Not Started variants normalize to open", () => {
      expect(normalizeStatus("Not Started")).toBe("open");
      expect(normalizeStatus("⬜ Not Started")).toBe("open");
      expect(normalizeStatus("NOT STARTED")).toBe("open");
      expect(normalizeStatus("Not started yet")).toBe("open");
    });

    test("pass-through guards around the not-started pattern", () => {
      expect(normalizeStatus("[OK] Not Started — intentional placeholder"))
        .toBe("[OK] Not Started — intentional placeholder");
      expect(normalizeStatus("not-a-bug")).toBe("not-a-bug");
    });
  });

  describe("loop-lore freeform pass-through", () => {
    test("intentional state notes pass through unchanged", () => {
      // These carry signal that classification would destroy.
      expect(normalizeStatus("not-a-bug")).toBe("not-a-bug");
      expect(normalizeStatus("stale")).toBe("stale");
      expect(normalizeStatus("[OK] Resolved")).toBe("[OK] Resolved");
      expect(normalizeStatus("[OK] Documented in docs/meta/workflow.md"))
        .toBe("[OK] Documented in docs/meta/workflow.md");
      expect(normalizeStatus("🔄 Split into two tickets below"))
        .toBe("🔄 Split into two tickets below");
      expect(normalizeStatus("🟡 Permanently Ongoing")).toBe("🟡 Permanently Ongoing");
    });
  });
});

// ── reconcile: orphan files ────────────────────────────────────

describe("reconcile orphan detection", () => {
  test("flags ticket file absent from index", () => {
    const ticketFiles = [{
      path: "x",
      filename: "TASK-NEW.md",
      title: "New",
      status: "open",
      statusValues: ["open"],
      type: "TASK",
      priority: "medium",
      epic: "",
      project: "",
      linearId: "",
      tags: [],
      upstream: "",
      hash: null,
      gitIssue: null,
      source: ".plan/tickets/TASK-NEW.md",
    }];
    const root = makeRoot();
    const report = reconcile(ticketFiles, new Map(), {}, false, root);
    expect(report.orphanFiles).toEqual(["TASK-NEW.md"]);
  });
});

// ── reconcile: phantom entries ─────────────────────────────────

describe("reconcile phantom detection", () => {
  test("entry with existing ticket source is not phantom", () => {
    const root = makeRoot();
    writeFileSync(join(root, ".plan/tickets/TASK-EXISTS.md"), "# TASK-EXISTS\n");
    const report = reconcile(
      [],
      new Map(),
      { "TASK-EXISTS": entry({ source: ".plan/tickets/TASK-EXISTS.md" }) },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual([]);
  });

  test("entry with existing epics source is not phantom (no re-anchor)", () => {
    const root = makeRoot();
    writeFileSync(join(root, ".plan/epics/epic-housing.md"), "# Epic Housing\n");
    const report = reconcile(
      [],
      new Map(),
      { "EPIC-HOUSING": entry({ extid: "EPIC-HOUSING", source: ".plan/epics/epic-housing.md" }) },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual([]);
  });

  test("entry with missing source is phantom", () => {
    const root = makeRoot();
    const report = reconcile(
      [],
      new Map(),
      { "TASK-GONE": entry({ source: "" }) },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual(["TASK-GONE"]);
  });

  test("entry with WRONG source pointing to .plan/tickets/ when file is in .plan/epics/ is NOT phantom", () => {
    // Regression: EPIC-* index entries historically had `source` pinned to
    // .plan/tickets/epic-foo.md while the file lived in
    // .plan/epics/epic-foo.md. Phantom detection must fall back to both
    // candidate dirs.
    const root = makeRoot();
    writeFileSync(join(root, ".plan/epics/epic-housing-base.md"), "# Epic Housing\n");
    const report = reconcile(
      [],
      new Map(),
      {
        "EPIC-HOUSING-BASE": entry({
          source: ".plan/tickets/epic-housing-base.md",
          title: "Housing",
        }),
      },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual([]);
  });

  test("entry with EPIC- prefix file under .plan/epics/ (case variant) is NOT phantom", () => {
    // Real-world variant: index extid is `EPIC-FOO` (uppercase), file is
    // `EPIC-FOO.md` (uppercase). The candidate set must include the exact
    // uppercase extid so case-sensitive file systems match.
    const root = makeRoot();
    writeFileSync(join(root, ".plan/epics/EPIC-FOO.md"), "# Epic Foo\n");
    const report = reconcile(
      [],
      new Map(),
      {
        "EPIC-FOO": entry({
          source: ".plan/tickets/EPIC-FOO.md",
          title: "Foo",
        }),
      },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual([]);
  });

  test("entry with epic- prefix file under .plan/epics/ (lowercase) is NOT phantom", () => {
    const root = makeRoot();
    writeFileSync(join(root, ".plan/epics/epic-foo.md"), "# Epic Foo\n");
    const report = reconcile(
      [],
      new Map(),
      {
        "EPIC-FOO": entry({
          source: ".plan/tickets/EPIC-FOO.md",
          title: "Foo",
        }),
      },
      false,
      root,
    );
    expect(report.phantomEntries).toEqual([]);
  });
});

// ── reconcile: hash provenance ─────────────────────────────────

describe("reconcile hash provenance", () => {
  test("valid commitHash is accepted, not placeholder/mismatch", () => {
    const report = reconcile(
      [],
      new Map(),
      { "TASK-SHIPPED": entry({ hash: "pending", commitHash: "9aefe593" }) },
      false,
      makeRoot(),
    );
    expect(report.placeholderHashes).toEqual([]);
    expect(report.hashMismatches).toEqual([]);
  });

  test("placeholder hash (no git issue, not a commit) is advisory", () => {
    const report = reconcile(
      [],
      new Map(),
      { "TASK-IM": entry({ hash: "123456789" }) },
      false,
      makeRoot(),
    );
    expect(report.placeholderHashes).toEqual([
      { extid: "TASK-IM", indexHash: "123456789", ticketTitle: "Some task" },
    ]);
    expect(report.hashMismatches).toEqual([]);
  });

  test("issue hash with matching title is clean", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("abc1234", {
      hash: "abc1234",
      status: "open",
      title: "TASK-000: Some Task",
      extid: "TASK-000",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-000": entry({ hash: "abc1234", title: "Some Task" }) },
      false,
      makeRoot(),
    );
    expect(report.hashMismatches).toEqual([]);
    expect(report.placeholderHashes).toEqual([]);
  });

  test("issue hash with mismatched title is a hard mismatch", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("abc1234", {
      hash: "abc1234",
      status: "open",
      title: "TASK-999: Something Else Entirely",
      extid: "TASK-999",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-000": entry({ hash: "abc1234", title: "Completely Unrelated Title" }) },
      false,
      makeRoot(),
    );
    expect(report.hashMismatches.length).toBeGreaterThan(0);
    expect(report.hashMismatches[0]?.extid).toBe("TASK-000");
  });

  test("pending hash is skipped entirely", () => {
    const report = reconcile(
      [],
      new Map(),
      { "TASK-P": entry({ hash: "pending" }) },
      false,
      makeRoot(),
    );
    expect(report.placeholderHashes).toEqual([]);
    expect(report.hashMismatches).toEqual([]);
  });
});

// ── reconcile: missing git_issue links ─────────────────────────

describe("reconcile missing git_issue links", () => {
  test("entry without git_issue but matching issue by extid is flagged", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("aaa1111", {
      hash: "aaa1111",
      status: "open",
      title: "TASK-LINKED: Linked Task",
      extid: "TASK-LINKED",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-LINKED": entry({ hash: "bbb2222", extid: "TASK-LINKED" }) },
      false,
      makeRoot(),
    );
    expect(report.missingGitIssueLinks).toEqual([
      {
        extid: "TASK-LINKED",
        suggestedGitIssue: "aaa1111",
        gitTitle: "TASK-LINKED: Linked Task",
      },
    ]);
  });

  test("entry with existing git_issue is not flagged", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("aaa1111", {
      hash: "aaa1111",
      status: "open",
      title: "TASK-LINKED: Linked Task",
      extid: "TASK-LINKED",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-LINKED": entry({ hash: "bbb2222", git_issue: "aaa1111", extid: "TASK-LINKED" }) },
      false,
      makeRoot(),
    );
    expect(report.missingGitIssueLinks).toEqual([]);
  });
});

// ── reconcile: stale open git issues ───────────────────────────

describe("reconcile stale open git issues", () => {
  test("done entry with open git issue is flagged", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ccc3333", {
      hash: "ccc3333",
      status: "open",
      title: "TASK-STALE: Stale Task",
      extid: "TASK-STALE",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-STALE": entry({ git_issue: "ccc3333", status: "done", extid: "TASK-STALE" }) },
      false,
      makeRoot(),
    );
    expect(report.staleOpenGitIssues).toEqual([
      {
        extid: "TASK-STALE",
        gitIssueHash: "ccc3333",
        indexStatus: "done",
      },
    ]);
  });

  test("done entry with closed git issue is not flagged", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ccc3333", {
      hash: "ccc3333",
      status: "closed",
      title: "TASK-STALE: Stale Task",
      extid: "TASK-STALE",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-STALE": entry({ git_issue: "ccc3333", status: "done", extid: "TASK-STALE" }) },
      false,
      makeRoot(),
    );
    expect(report.staleOpenGitIssues).toEqual([]);
  });

  test("open entry with open git issue is not flagged", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ccc3333", {
      hash: "ccc3333",
      status: "open",
      title: "TASK-ACTIVE: Active Task",
      extid: "TASK-ACTIVE",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-ACTIVE": entry({ git_issue: "ccc3333", status: "open", extid: "TASK-ACTIVE" }) },
      false,
      makeRoot(),
    );
    expect(report.staleOpenGitIssues).toEqual([]);
  });
});

// ── reconcile: orphan git issues ───────────────────────────────

describe("reconcile orphan git issues", () => {
  test("open issue with no matching index entry is orphan", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ddd4444", {
      hash: "ddd4444",
      status: "open",
      title: "TASK-ORPHAN: Orphan Issue",
      extid: "TASK-ORPHAN",
    });
    const report = reconcile(
      [],
      issues,
      {}, // empty index
      false,
      makeRoot(),
    );
    expect(report.orphanGitIssues).toEqual([
      {
        hash: "ddd4444",
        extid: "TASK-ORPHAN",
        title: "TASK-ORPHAN: Orphan Issue",
      },
    ]);
  });

  test("open issue with matching index entry is not orphan", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ddd4444", {
      hash: "ddd4444",
      status: "open",
      title: "TASK-EXISTS: Existing Task",
      extid: "TASK-EXISTS",
    });
    const report = reconcile(
      [],
      issues,
      { "TASK-EXISTS": entry({ extid: "TASK-EXISTS" }) },
      false,
      makeRoot(),
    );
    expect(report.orphanGitIssues).toEqual([]);
  });

  test("closed issue with no index entry is not orphan", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ddd4444", {
      hash: "ddd4444",
      status: "closed",
      title: "TASK-CLOSED: Closed Issue",
      extid: "TASK-CLOSED",
    });
    const report = reconcile(
      [],
      issues,
      {},
      false,
      makeRoot(),
    );
    expect(report.orphanGitIssues).toEqual([]);
  });

  test("open issue without extid is not orphan", () => {
    const issues = new Map<string, GitIssue>();
    issues.set("ddd4444", {
      hash: "ddd4444",
      status: "open",
      title: "Some random idea without prefix",
      extid: null,
    });
    const report = reconcile(
      [],
      issues,
      {},
      false,
      makeRoot(),
    );
    expect(report.orphanGitIssues).toEqual([]);
  });
});

// ── reconcile: unbound-to-epic advisory ────────────────────────

describe("reconcile unbound-to-epic advisory", () => {
  test("epicless non-epic entry is listed", () => {
    const report = reconcile(
      [],
      new Map(),
      { "TASK-NOEPIC": entry({ extid: "TASK-NOEPIC", epic: "" }) },
      false,
      makeRoot(),
    );
    expect(report.unboundEpics).toEqual(["TASK-NOEPIC"]);
  });

  test("EPIC-typed entry with empty epic is not listed", () => {
    const report = reconcile(
      [],
      new Map(),
      { "EPIC-ROOT": entry({ extid: "EPIC-ROOT", type: "EPIC", epic: "" }) },
      false,
      makeRoot(),
    );
    expect(report.unboundEpics).toEqual([]);
  });

  test("entry bound to an epic is not listed", () => {
    const report = reconcile(
      [],
      new Map(),
      { "TASK-BOUND": entry({ extid: "TASK-BOUND", epic: "epic-auth.md" }) },
      false,
      makeRoot(),
    );
    expect(report.unboundEpics).toEqual([]);
  });

  test("entry missing the epic field entirely (raw index JSON) is listed", () => {
    // index.json entries come from disk and may lack fields the interface
    // declares — reconcile must treat a missing epic like an empty one.
    const index = JSON.parse(
      "{\"TASK-RAW\":{\"hash\":\"pending\",\"extid\":\"TASK-RAW\",\"type\":\"TASK\","
        + "\"title\":\"Raw entry\",\"label\":\"task\",\"priority\":\"medium\",\"tags\":[],\"source\":\"\"}}",
    ) as Record<string, IndexEntry>;
    const report = reconcile([], new Map(), index, false, makeRoot());
    expect(report.unboundEpics).toEqual(["TASK-RAW"]);
  });
});

// ── reconcile diff-scope filter ────────────────────────────────

describe("reconcile diff-scope filtering", () => {
  test("out-of-scope drift is filtered, in-scope kept", () => {
    const root = makeRoot();
    const issues = new Map<string, GitIssue>([
      ["aaa1111", {
        hash: "aaa1111",
        status: "done",
        title: "TASK-KEEP: kept",
        extid: "TASK-KEEP",
      }],
      ["bbb2222", {
        hash: "bbb2222",
        status: "done",
        title: "TASK-DROP: dropped",
        extid: "TASK-DROP",
      }],
    ]);
    const index = {
      "TASK-KEEP": entry({ extid: "TASK-KEEP", hash: "aaa1111", status: "In Progress" }),
      "TASK-DROP": entry({ extid: "TASK-DROP", hash: "bbb2222", status: "In Progress" }),
    };
    const report = reconcile([], issues, index, false, root, new Set(["TASK-KEEP"]));
    expect(report.statusMismatches.map((m) => m.extid)).toEqual(["TASK-KEEP"]);
  });

  test("extid match is case-normalized (index key vs filename stem)", () => {
    const root = makeRoot();
    // Index key lowercase, scope set carries the uppercased filename stem.
    const report = reconcile(
      [],
      new Map(),
      { "task-case": entry({ extid: "TASK-CASE", source: "" }) },
      false,
      root,
      new Set(["TASK-CASE"]),
    );
    expect(report.phantomEntries).toEqual(["task-case"]);
  });

  test("empty scope set filters every extid-keyed category", () => {
    const root = makeRoot();
    writeFileSync(join(root, ".plan/tickets/TASK-ORPHAN.md"), "# TASK-ORPHAN\n");
    const files = [
      parseTicketFile(join(root, ".plan/tickets/TASK-ORPHAN.md"), ".plan/tickets/TASK-ORPHAN.md"),
    ]
      .filter((f) => f !== null);
    const index = { "TASK-PHANTOM": entry({ extid: "TASK-PHANTOM", source: "" }) };
    const report = reconcile(files, new Map(), index, false, root, new Set());
    expect(report.orphanFiles).toEqual([]);
    expect(report.phantomEntries).toEqual([]);
  });
});

// ── parseTicketFile ────────────────────────────────────────────

describe("parseTicketFile", () => {
  test("parses header **Tags:** comma-list, dropping empty items", () => {
    const root = makeRoot();
    try {
      const path = join(root, ".plan/tickets", "TASK-TAGGED.md");
      writeFileSync(
        path,
        "# TASK-TAGGED: Tagged\n\n**Status:** open\n**Priority:** medium\n**Tags:** a, b,, c\n",
      );
      const tf = parseTicketFile(path);
      expect(tf?.tags).toEqual(["a", "b", "c"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("strips bracket/quote/backtick adornments from a JSON-array-style Tags line", () => {
    const root = makeRoot();
    try {
      const path = join(root, ".plan/tickets", "TASK-ADORNED.md");
      writeFileSync(
        path,
        "# TASK-ADORNED: Adorned\n\n**Status:** open\n**Tags:** [check, \"inference\", `worktree`]\n",
      );
      const tf = parseTicketFile(path);
      // Un-normalized these yield ghost `[check` / `inference]` /
      // backticked matrix rows (BUG-tag-parser-keeps-bracket-quote-...).
      expect(tf?.tags).toEqual(["check", "inference", "worktree"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("drops adornment-only and empty Tags tokens", () => {
    const root = makeRoot();
    try {
      const path = join(root, ".plan/tickets", "TASK-EMPTY-TOKS.md");
      writeFileSync(
        path,
        "# TASK-EMPTY-TOKS: Empty tokens\n\n**Status:** open\n**Tags:** a, [], ``, , [ b ]\n",
      );
      const tf = parseTicketFile(path);
      expect(tf?.tags).toEqual(["a", "b"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("absent **Tags:** yields an empty array", () => {
    const root = makeRoot();
    try {
      const path = join(root, ".plan/tickets", "TASK-UNTAGGED.md");
      writeFileSync(path, "# TASK-UNTAGGED: Untagged\n\n**Status:** open\n");
      const tf = parseTicketFile(path);
      expect(tf?.tags).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("body prose beyond the 30-line header does not pollute epic or tags", () => {
    const root = makeRoot();
    try {
      const path = join(root, ".plan/tickets", "TASK-POLLUTED.md");
      const filler = Array.from({ length: 40 }, (_, i) => `filler line ${i}`);
      writeFileSync(
        path,
        "# TASK-POLLUTED: Polluted\n\n**Status:** open\n**Priority:** medium\n\n## Summary\n\n"
          + `${filler.join("\n")}\n\n**Epic:** body-prose-epic\n**Tags:** body-prose-tag\n`,
      );
      const tf = parseTicketFile(path);
      expect(tf?.epic).toBe("");
      expect(tf?.tags).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Dual-status lockstep with omp-plugins /find-work (roster.ts
  // planFileTicket): reconciled tickets carry a legacy `**Status:**` line
  // plus a follow-up `**Status**:` marker — giwt and the roster must
  // classify them identically (BUG-parseticketfile-vs-omp-roster-
  // divergence-on-dual-status-tick).
  describe("dual-status lines (omp-plugins /find-work lockstep)", () => {
    test("legacy 'closed' keyword on the FIRST line closes (Shape A)", () => {
      const root = makeRoot();
      try {
        const path = join(root, ".plan/tickets", "EPIC-030.md");
        writeFileSync(
          path,
          "# EPIC-030: Dup stub\n\n**Status:** Not Started → closed (duplicate)\n\n## Notes\n**Status**: duplicate-of-epic-llm-queue\n",
        );
        expect(parseTicketFile(path)?.status).toBe("done");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    test("open FIRST line + done follow-up marker closes (Shape B — roster parity)", () => {
      const root = makeRoot();
      try {
        const path = join(root, ".plan/tickets", "EPIC-058.md");
        writeFileSync(
          path,
          "# EPIC-058: Dup stub\n\n**Status:** Not Started\n**Status**: duplicate-of-epic-locations\n",
        );
        expect(parseTicketFile(path)?.status).toBe("done");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    test("colon-outside-bold single status line parses (**Status**: done)", () => {
      const root = makeRoot();
      try {
        const path = join(root, ".plan/tickets", "TASK-COLON.md");
        writeFileSync(path, "# TASK-COLON: Colon out\n\n**Status**: done\n");
        expect(parseTicketFile(path)?.status).toBe("done");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    test("no done line anywhere: FIRST line wins (in_progress preserved)", () => {
      const root = makeRoot();
      try {
        const path = join(root, ".plan/tickets", "TASK-OPEN.md");
        writeFileSync(
          path,
          "# TASK-OPEN: Open work\n\n**Status:** In Progress\n**Status**: waiting-on-review\n",
        );
        expect(parseTicketFile(path)?.status).toBe("in_progress");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    test("done wording inside body prose (non-status line) never closes", () => {
      const root = makeRoot();
      try {
        const path = join(root, ".plan/tickets", "TASK-PROSE.md");
        writeFileSync(
          path,
          "# TASK-PROSE: Prose\n\n**Status:** open\n\nRelated: closed by epic-42 later.\n",
        );
        expect(parseTicketFile(path)?.status).toBe("open");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});
