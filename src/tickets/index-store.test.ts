// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Ticket index storage seam coverage (FEAT-shard-ticket-index): the legacy
 * single index.json layout stays byte-for-byte identical (index bytes, sidecar
 * stamp, manual-edit remedy), the sharded layout migrates one-way and merges
 * losslessly, and every corrupt/unsafe shard state fails closed with the
 * offending path in the message instead of silently returning {}.
 *
 * Resource contract (parallel-safe): each test owns a private mkdtempSync()
 * fixture under the giwt scratch root and removes it in afterEach, so a
 * failing test cannot leak into others. No fixed paths, no shared mutable
 * state, no ordering dependence.
 *
 * Convention: NO mock.module (repo convention — see src/commands/gi.test.ts).
 * The linked-worktree case uses a real git repo with a real linked worktree,
 * mirroring src/tickets/sync-worktree.test.ts.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isolatedGitEnv } from "../utils/git";
import { resolveLogLevel, setLogLevel } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import {
  indexArtifactPaths,
  indexLayout,
  LEGACY_INDEX,
  MANIFEST_NAME,
  migrateToShards,
  readIndexStore,
  refreshShardManifest,
  writeIndexStore,
} from "./index-store";

// ── Fixture helpers ────────────────────────────────────────────

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(scratchRoot(), "giwt-index-store-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function ticketsDir(): string {
  const path = join(dir, ".plan", "tickets");
  mkdirSync(path, { recursive: true });
  return path;
}

function readBytes(path: string): string {
  return readFileSync(path, "utf8");
}

/** Silence the seam's raw()/log() chatter (convention: sync-worktree.test.ts). */
function quiet(): { stdout: () => string; restore: () => void; } {
  const out = spyOn(process.stdout, "write");
  out.mockImplementation(() => true);
  const err = spyOn(process.stderr, "write");
  err.mockImplementation(() => true);
  return {
    stdout: () => [...out.mock.calls, ...err.mock.calls].map((call) => String(call[0])).join(""),
    restore: () => {
      out.mockRestore();
      err.mockRestore();
    },
  };
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe", env: isolatedGitEnv() });
}

/** Main checkout with one commit plus one linked worktree; returns the
 *  linked worktree path. */
function initRepoWithWorktree(): string {
  const main = join(dir, "main");
  mkdirSync(main, { recursive: true });
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "test@example.com");
  git(main, "config", "user.name", "test");
  git(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, "f.txt"), "x\n");
  git(main, "add", "-A");
  git(main, "commit", "-q", "-m", "init");
  const wt = join(dir, "wt-1");
  git(main, "worktree", "add", "-q", "-b", "wt-branch-1", wt);
  return wt;
}

// ── Tests ──────────────────────────────────────────────────────

describe("index-store legacy layout", () => {
  test("legacy read/write round-trip keeps the exact index bytes and the stamp", () => {
    const td = ticketsDir();
    const indexPath = join(td, LEGACY_INDEX);
    const entries = {
      "TASK-ONE": { extid: "TASK-ONE", status: "open" },
      "BUG-TWO": { extid: "BUG-TWO", status: "open" },
    };
    const silencer = quiet();
    try {
      writeIndexStore({ repoRoot: dir, indexPath, sorted: entries });
    } finally {
      silencer.restore();
    }

    expect(readBytes(indexPath)).toBe(`${JSON.stringify(entries, null, 2)}\n`);
    expect(existsSync(`${indexPath}.stamp`)).toBe(true);
    expect(readIndexStore(td)).toEqual(entries);
    expect(readIndexStore(indexPath)).toEqual(entries);
  });

  test("legacy index with a hand-edited body still throws the manual-edit remedy", () => {
    const td = ticketsDir();
    const indexPath = join(td, LEGACY_INDEX);
    const silencer = quiet();
    try {
      writeIndexStore({
        repoRoot: dir,
        indexPath,
        sorted: { "TASK-ONE": { extid: "TASK-ONE" } },
      });
    } finally {
      silencer.restore();
    }
    // Out-of-band edit after the stamp was written.
    writeFileSync(
      indexPath,
      "{\"TASK-ONE\":{\"extid\":\"TASK-ONE\"},\"BUG-X\":{\"extid\":\"BUG-X\"}}\n",
    );

    expect(() => readIndexStore(td)).toThrow(
      /frontmatter is source of truth; edit the \.md and run giwt sync/,
    );
    expect(() => readIndexStore(td)).toThrow(/index[.]json/);
  });
});

describe("index-store sharded layout", () => {
  test("migration groups keys into per-prefix shards and drops the monolith", () => {
    const td = ticketsDir();
    const indexPath = join(td, LEGACY_INDEX);
    const entries = {
      "BUG-ONE": { extid: "BUG-ONE" },
      "BUG-TWO": { extid: "BUG-TWO" },
      "TASK-ONE": { extid: "TASK-ONE" },
      "FEAT-ONE": { extid: "FEAT-ONE" },
    };
    writeFileSync(indexPath, `${JSON.stringify(entries, null, 2)}\n`);

    const result = migrateToShards(td);
    expect(result.changed).toBe(true);
    expect(result.shards).toBe(3);

    expect(existsSync(join(td, "index.BUG.json"))).toBe(true);
    expect(existsSync(join(td, "index.TASK.json"))).toBe(true);
    expect(existsSync(join(td, "index.FEAT.json"))).toBe(true);
    expect(existsSync(join(td, MANIFEST_NAME))).toBe(true);
    // No monolith remains.
    expect(existsSync(indexPath)).toBe(false);
    expect(existsSync(`${indexPath}.stamp`)).toBe(false);

    expect(JSON.parse(readBytes(join(td, "index.BUG.json")))).toEqual({
      "BUG-ONE": { extid: "BUG-ONE" },
      "BUG-TWO": { extid: "BUG-TWO" },
    });
    expect(JSON.parse(readBytes(join(td, "index.TASK.json")))).toEqual({
      "TASK-ONE": { extid: "TASK-ONE" },
    });
    expect(JSON.parse(readBytes(join(td, "index.FEAT.json")))).toEqual({
      "FEAT-ONE": { extid: "FEAT-ONE" },
    });

    // Every entry survives the migration.
    expect(readIndexStore(td)).toEqual(entries);
  });

  test("second migration is a no-op and leaves the shard bytes untouched", () => {
    const td = ticketsDir();
    writeFileSync(
      join(td, LEGACY_INDEX),
      `${
        JSON.stringify(
          { "BUG-ONE": { extid: "BUG-ONE" }, "TASK-ONE": { extid: "TASK-ONE" } },
          null,
          2,
        )
      }\n`,
    );
    expect(migrateToShards(td).changed).toBe(true);

    const before = {
      bug: readBytes(join(td, "index.BUG.json")),
      task: readBytes(join(td, "index.TASK.json")),
      manifest: readBytes(join(td, MANIFEST_NAME)),
    };

    const second = migrateToShards(td);
    expect(second.changed).toBe(false);
    expect(second.shards).toBe(2);

    expect(readBytes(join(td, "index.BUG.json"))).toBe(before.bug);
    expect(readBytes(join(td, "index.TASK.json"))).toBe(before.task);
    expect(readBytes(join(td, MANIFEST_NAME))).toBe(before.manifest);
  });
});

describe("index-store fail-closed behavior", () => {
  /** Migrated layout with one BUG shard and one TASK shard. */
  function shardedFixture(): string {
    const td = ticketsDir();
    writeFileSync(
      join(td, LEGACY_INDEX),
      `${
        JSON.stringify(
          { "BUG-ONE": { extid: "BUG-ONE" }, "TASK-ONE": { extid: "TASK-ONE" } },
          null,
          2,
        )
      }\n`,
    );
    migrateToShards(td);
    return td;
  }

  function writeManifest(td: string, manifest: unknown): void {
    writeFileSync(join(td, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  test("missing shard file fails closed with the shard path", () => {
    const td = shardedFixture();
    rmSync(join(td, "index.BUG.json"));

    expect(() => readIndexStore(td)).toThrow(/index[.]BUG[.]json/);
    expect(() => readIndexStore(td)).toThrow(/missing ticket index shard/);
  });

  test("hand-edited shard (checksum mismatch) fails closed with the manual-edit remedy", () => {
    const td = shardedFixture();
    writeFileSync(
      join(td, "index.BUG.json"),
      `${JSON.stringify({ "BUG-X": { extid: "BUG-X" } }, null, 2)}\n`,
    );

    expect(() => readIndexStore(td)).toThrow(/index[.]BUG[.]json/);
    expect(() => readIndexStore(td)).toThrow(
      /frontmatter is source of truth; edit the \.md and run giwt sync/,
    );
  });

  test("invalid JSON shard fails closed with the shard path", () => {
    const td = shardedFixture();
    const broken = "{not json\n";
    writeFileSync(join(td, "index.BUG.json"), broken);
    // Keep the manifest checksum consistent so the parse error is reached.
    const manifest = JSON.parse(readBytes(join(td, MANIFEST_NAME))) as {
      shards: Array<Record<string, unknown>>;
    };
    for (const shard of manifest.shards) {
      if (shard.path === "index.BUG.json") {
        shard.sha256 = new Bun.CryptoHasher("sha256").update(broken).digest("hex");
        shard.count = 0;
      }
    }
    writeManifest(td, manifest);

    expect(() => readIndexStore(td)).toThrow(/index[.]BUG[.]json/);
    expect(() => readIndexStore(td)).toThrow(/invalid JSON/);
  });

  test("malformed manifest fails closed with the manifest path", () => {
    const td = shardedFixture();
    writeManifest(td, { version: 99, shards: "nope" });

    expect(() => readIndexStore(td)).toThrow(/index[.]shards[.]json/);
    expect(() => readIndexStore(td)).toThrow(/malformed shard manifest/);
  });

  test("unsafe manifest shard path fails closed instead of escaping the tickets dir", () => {
    const td = shardedFixture();
    const manifest = JSON.parse(readBytes(join(td, MANIFEST_NAME))) as {
      shards: Array<Record<string, unknown>>;
    };
    for (const shard of manifest.shards) {
      if (shard.path === "index.BUG.json") shard.path = "../escape.json";
    }
    writeManifest(td, manifest);

    expect(() => readIndexStore(td)).toThrow(/unsafe shard path/);
    expect(() => readIndexStore(td)).toThrow(/\.\.\/escape[.]json/);
    expect(existsSync(join(dir, ".plan", "escape.json"))).toBe(false);
  });
});

describe("index-store disjoint branch writes", () => {
  test("a BUG-only branch write touches only the BUG shard; TASK/BUG merge stays lossless", () => {
    const td = ticketsDir();
    writeFileSync(
      join(td, LEGACY_INDEX),
      `${
        JSON.stringify({ "BUG-1": { extid: "BUG-1" }, "TASK-1": { extid: "TASK-1" } }, null, 2)
      }\n`,
    );
    migrateToShards(td);

    const base = { "BUG-1": { extid: "BUG-1" }, "TASK-1": { extid: "TASK-1" } };
    const silencer = quiet();
    try {
      writeIndexStore({ repoRoot: dir, indexPath: join(td, LEGACY_INDEX), sorted: base });
    } finally {
      silencer.restore();
    }

    const bugBefore = readBytes(join(td, "index.BUG.json"));
    const taskBefore = readBytes(join(td, "index.TASK.json"));

    // Branch A adds a BUG ticket only.
    const branchA = { ...base, "BUG-2": { extid: "BUG-2" } };
    const silencerA = quiet();
    try {
      writeIndexStore({ repoRoot: dir, indexPath: join(td, LEGACY_INDEX), sorted: branchA });
    } finally {
      silencerA.restore();
    }

    expect(readBytes(join(td, "index.BUG.json"))).not.toBe(bugBefore);
    expect(readBytes(join(td, "index.TASK.json"))).toBe(taskBefore);
    expect(readIndexStore(td)).toEqual(branchA);

    // Branch B adds a TASK ticket only: the BUG shard stays byte-identical.
    const bugAfterA = readBytes(join(td, "index.BUG.json"));
    const taskAfterA = readBytes(join(td, "index.TASK.json"));
    const branchB = { ...branchA, "TASK-2": { extid: "TASK-2" } };
    const silencerB = quiet();
    try {
      writeIndexStore({ repoRoot: dir, indexPath: join(td, LEGACY_INDEX), sorted: branchB });
    } finally {
      silencerB.restore();
    }

    expect(readBytes(join(td, "index.TASK.json"))).not.toBe(taskAfterA);
    expect(readBytes(join(td, "index.BUG.json"))).toBe(bugAfterA);

    // Union of both branches is preserved — no entry lost across passes.
    expect(readIndexStore(td)).toEqual(branchB);
    expect(Object.keys(readIndexStore(td)).sort()).toEqual([
      "BUG-1",
      "BUG-2",
      "TASK-1",
      "TASK-2",
    ]);
  });
});

describe("index-store linked worktree", () => {
  // Pin the logger: other test files may leak GIWT_LOG/GIWT_OUTPUT, and a
  // raised level would swallow the deferral line this suite asserts on.
  let prevLog: string | undefined;

  beforeEach(() => {
    prevLog = process.env.GIWT_LOG;
    process.env.GIWT_LOG = "info";
    setLogLevel("info");
  });

  afterEach(() => {
    if (prevLog === undefined) delete process.env.GIWT_LOG;
    else process.env.GIWT_LOG = prevLog;
    setLogLevel(resolveLogLevel(prevLog) ?? "info");
  });

  test("writeIndexStore defers in a linked worktree: no shard, no manifest, no index write", () => {
    const wt = initRepoWithWorktree();
    const wtTickets = join(wt, ".plan", "tickets");
    mkdirSync(wtTickets, { recursive: true });

    const silencer = quiet();
    try {
      writeIndexStore({
        repoRoot: wt,
        indexPath: join(wtTickets, LEGACY_INDEX),
        sorted: { "TASK-1": { extid: "TASK-1" } },
      });
      expect(silencer.stdout()).toContain("index write deferred");
    } finally {
      silencer.restore();
    }

    expect(existsSync(join(wtTickets, LEGACY_INDEX))).toBe(false);
    expect(existsSync(join(wtTickets, MANIFEST_NAME))).toBe(false);
    expect(existsSync(join(wtTickets, "index.TASK.json"))).toBe(false);
    expect(existsSync(join(wtTickets, "index.BUG.json"))).toBe(false);
  });

  test("writeIndexStore defers in a linked worktree even when a sharded layout is active", () => {
    const wt = initRepoWithWorktree();
    const wtTickets = join(wt, ".plan", "tickets");
    mkdirSync(wtTickets, { recursive: true });
    writeFileSync(
      join(wtTickets, LEGACY_INDEX),
      `${JSON.stringify({ "TASK-1": { extid: "TASK-1" } }, null, 2)}\n`,
    );
    migrateToShards(wtTickets);

    const taskBefore = readBytes(join(wtTickets, "index.TASK.json"));
    const manifestBefore = readBytes(join(wtTickets, MANIFEST_NAME));

    const silencer = quiet();
    try {
      writeIndexStore({
        repoRoot: wt,
        indexPath: join(wtTickets, LEGACY_INDEX),
        sorted: { "TASK-1": { extid: "TASK-1" }, "TASK-2": { extid: "TASK-2" } },
      });
      expect(silencer.stdout()).toContain("index write deferred");
    } finally {
      silencer.restore();
    }

    expect(readBytes(join(wtTickets, "index.TASK.json"))).toBe(taskBefore);
    expect(readBytes(join(wtTickets, MANIFEST_NAME))).toBe(manifestBefore);
  });
});

describe("index-store layout reporting and repair", () => {
  function writeLegacy(td: string, entries: Record<string, unknown>): void {
    writeFileSync(join(td, LEGACY_INDEX), `${JSON.stringify(entries, null, 2)}\n`);
  }

  function writeManifest(td: string, manifest: unknown): void {
    writeFileSync(join(td, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  function readManifest(
    td: string,
  ): { shards: Array<{ prefix: string; path: string; count: number; sha256: string; }>; } {
    return JSON.parse(readBytes(join(td, MANIFEST_NAME))) as {
      shards: Array<{ prefix: string; path: string; count: number; sha256: string; }>;
    };
  }

  test("indexLayout and indexArtifactPaths follow the active layout", () => {
    const td = ticketsDir();
    expect(indexLayout(td)).toEqual({ layout: "legacy", shardCount: 0 });
    expect(indexArtifactPaths(td)).toEqual([join(td, LEGACY_INDEX)]);

    writeLegacy(td, { "BUG-1": { extid: "BUG-1" } });
    migrateToShards(td);
    expect(indexLayout(td)).toEqual({ layout: "sharded", shardCount: 1 });
    expect(indexArtifactPaths(td)).toEqual([
      join(td, MANIFEST_NAME),
      join(td, "index.BUG.json"),
    ]);
    expect(readIndexStore(td)).toEqual({ "BUG-1": { extid: "BUG-1" } });
  });

  test("manifest count mismatch and duplicate keys fail closed", () => {
    const td = ticketsDir();
    writeLegacy(td, { "BUG-1": { extid: "BUG-1" } });
    migrateToShards(td);
    const manifest = readManifest(td);
    manifest.shards[0]!.count = 7;
    writeManifest(td, manifest);
    expect(() => readIndexStore(td)).toThrow(/shard count mismatch/);

    const twinBytes = `${JSON.stringify({ "BUG-1": { extid: "BUG-1" } }, null, 2)}\n`;
    writeFileSync(join(td, "index.TASK.json"), twinBytes);
    manifest.shards[0]!.count = 1;
    manifest.shards.push({
      prefix: "TASK",
      path: "index.TASK.json",
      count: 1,
      sha256: new Bun.CryptoHasher("sha256").update(twinBytes).digest("hex"),
    });
    writeManifest(td, manifest);
    expect(() => readIndexStore(td)).toThrow(/duplicate ticket BUG-1 across shards/);
  });

  test("unreadable manifest fails closed with the manifest path", () => {
    const td = ticketsDir();
    mkdirSync(join(td, MANIFEST_NAME));
    expect(() => readIndexStore(td)).toThrow(/index[.]shards[.]json/);
    expect(() => readIndexStore(td)).toThrow(/unreadable/);
  });

  test("refreshShardManifest re-anchors a repaired shard", () => {
    const td = ticketsDir();
    writeLegacy(td, { "BUG-1": { extid: "BUG-1" } });
    migrateToShards(td);
    const repaired = { "BUG-2": { extid: "BUG-2" } };
    writeFileSync(join(td, "index.BUG.json"), `${JSON.stringify(repaired, null, 2)}\n`);

    expect(() => readIndexStore(td)).toThrow(/frontmatter is source of truth/);
    refreshShardManifest(td);
    expect(readIndexStore(td)).toEqual(repaired);
  });

  test("a failed migration rolls back and keeps the legacy monolith", () => {
    const td = ticketsDir();
    const entries = { "BUG-1": { extid: "BUG-1" }, "TASK-1": { extid: "TASK-1" } };
    writeLegacy(td, entries);
    // Block the atomic temp write; the catch must not leave partial shards.
    mkdirSync(join(td, `index.BUG.json.tmp-${process.pid}`));
    expect(() => migrateToShards(td)).toThrow(/index[.]BUG[.]json/);
    expect(readIndexStore(td)).toEqual(entries);
    expect(existsSync(join(td, MANIFEST_NAME))).toBe(false);
    expect(existsSync(join(td, "index.TASK.json"))).toBe(false);
  });
});

describe("index-store mixed layout and rewrite discipline", () => {
  test("legacy index.json beside shards is refused by every seam entry point", () => {
    const td = ticketsDir();
    writeFileSync(
      join(td, LEGACY_INDEX),
      `${JSON.stringify({ "BUG-1": { extid: "BUG-1" } }, null, 2)}\n`,
    );
    migrateToShards(td);
    writeFileSync(join(td, LEGACY_INDEX), "{}\n");

    expect(() => readIndexStore(td)).toThrow(/mixed ticket index layout/);
    expect(() => readIndexStore(td)).toThrow(/index[.]shards[.]json/);
    expect(() => indexLayout(td)).toThrow(/mixed ticket index layout/);
    expect(() => migrateToShards(td)).toThrow(/mixed ticket index layout/);
    const silencer = quiet();
    try {
      expect(() =>
        writeIndexStore({ repoRoot: dir, indexPath: join(td, LEGACY_INDEX), sorted: {} })
      ).toThrow(/mixed ticket index layout/);
    } finally {
      silencer.restore();
    }
  });

  test("only the changed shard is rewritten; a repeat write is byte-stable", () => {
    const td = ticketsDir();
    const entries = { "BUG-1": { extid: "BUG-1" }, "TASK-1": { extid: "TASK-1" } };
    writeFileSync(join(td, LEGACY_INDEX), `${JSON.stringify(entries, null, 2)}\n`);
    migrateToShards(td);
    const bugPath = join(td, "index.BUG.json");
    const taskPath = join(td, "index.TASK.json");
    const past = new Date("2001-01-01T00:00:00.000Z");
    utimesSync(bugPath, past, past);
    utimesSync(taskPath, past, past);
    const bugMtime = statSync(bugPath).mtimeMs;
    const taskMtime = statSync(taskPath).mtimeMs;

    const writeAll = (sorted: typeof entries & Record<string, unknown>): void => {
      const silencer = quiet();
      try {
        writeIndexStore({ repoRoot: dir, indexPath: join(td, LEGACY_INDEX), sorted });
      } finally {
        silencer.restore();
      }
    };
    writeAll(entries);
    expect(statSync(bugPath).mtimeMs).toBe(bugMtime);
    expect(statSync(taskPath).mtimeMs).toBe(taskMtime);

    const before = {
      bug: readBytes(bugPath),
      task: readBytes(taskPath),
      manifest: readBytes(join(td, MANIFEST_NAME)),
    };
    writeAll(entries);
    expect(readBytes(bugPath)).toBe(before.bug);
    expect(readBytes(taskPath)).toBe(before.task);
    expect(readBytes(join(td, MANIFEST_NAME))).toBe(before.manifest);

    const changed = { ...entries, "BUG-2": { extid: "BUG-2" } };
    writeAll(changed);
    expect(statSync(bugPath).mtimeMs).toBeGreaterThan(bugMtime);
    expect(statSync(taskPath).mtimeMs).toBe(taskMtime);
    expect(readIndexStore(td)).toEqual(changed);
  });

  test("migration sorts shard keys and sanitizes bucket prefixes", () => {
    const td = ticketsDir();
    const entries = {
      "task-b": { extid: "task-b" },
      "BUG-2": { extid: "BUG-2" },
      "9lives-x": { extid: "9lives-x" },
      "task-a": { extid: "task-a" },
      "BUG-1": { extid: "BUG-1" },
    };
    writeFileSync(join(td, LEGACY_INDEX), `${JSON.stringify(entries, null, 2)}\n`);
    migrateToShards(td);

    expect(existsSync(join(td, "index.TASK.json"))).toBe(true);
    expect(existsSync(join(td, "index.BUG.json"))).toBe(true);
    expect(existsSync(join(td, "index.MISC.json"))).toBe(true);
    expect(Object.keys(JSON.parse(readBytes(join(td, "index.TASK.json"))))).toEqual([
      "task-a",
      "task-b",
    ]);
    expect(Object.keys(JSON.parse(readBytes(join(td, "index.BUG.json"))))).toEqual([
      "BUG-1",
      "BUG-2",
    ]);
    expect(readIndexStore(td)).toEqual(entries);
  });
});
