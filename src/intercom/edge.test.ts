// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Edge-branch tests for the intercom modules: vanished stores, unreadable
 * claim files, non-EEXIST claim collisions, non-repo identity probes, and
 * the jsonl no-op scaffold. Complements the per-module suites.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchRoot } from "../utils/scratch-tmp";
import { backendJsonl } from "./backend-jsonl";
import { claimLane, writeFixed } from "./claims";
import { applyGc, planGc } from "./gc";
import { gitCommonDirAbs } from "./ids";
import { projectLanes } from "./projection";
import { DEFAULT_RETENTION, type IntercomRetention } from "./types";

let root = "";
const oldRoots: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(scratchRoot(), "giwt-intercom-edge-"));
  oldRoots.push(root);
});

afterEach(() => {
  for (const dir of oldRoots.splice(0)) {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

const RETENTION: IntercomRetention = DEFAULT_RETENTION;
const NOW = Date.parse("2026-11-11T12:00:00Z");

describe("planGc edge branches", () => {
  it("vanished store and state root produce an empty plan", () => {
    const plan = planGc({
      storeDir: join(root, "missing-store"),
      stateRoot: join(root, "missing-root"),
      retention: RETENTION,
      nowMs: NOW,
    });
    expect(plan.archived).toEqual([]);
    expect(plan.stamped).toEqual([]);
    expect(plan.orphans).toEqual([]);
  });

  it("non-project dirs in the state root are skipped, not reported orphan", () => {
    const stateRoot = join(root, "state");
    mkdirSync(join(stateRoot, "foreign-dir"), { recursive: true });
    writeFileSync(join(stateRoot, "foreign-dir", "project.json"), "{not json");
    const plan = planGc({
      storeDir: join(root, "store"),
      stateRoot: stateRoot,
      retention: RETENTION,
      nowMs: NOW,
    });
    expect(plan.orphans).toEqual([]);
  });

  it("unreadable aged LANE file is never stamped blindly", () => {
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    const lane = join(store, "LANE-old.md");
    writeFileSync(lane, "owner=edge-agent\n");
    const past = new Date(NOW - 40 * 24 * 60 * 60 * 1000);
    utimesSync(lane, past, past);
    chmodSync(lane, 0o000);
    try {
      const plan = planGc({
        storeDir: store,
        stateRoot: join(root, "state"),
        retention: RETENTION,
        nowMs: NOW,
      });
      expect(plan.stamped.some((s) => s.name === "LANE-old.md")).toBe(false);
    } finally {
      chmodSync(lane, 0o600);
    }
  });
});

describe("claim edge branches", () => {
  it("claim file replaced by a directory still fails as taken", () => {
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    mkdirSync(join(store, "LANE-x.md"));
    expect(() => claimLane({ storeDir: store, lane: "x", owner: "edge-agent" })).toThrow(
      /already claimed/,
    );
  });

  it("completion report colliding with a directory still fails as reported", () => {
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    mkdirSync(join(store, "FIXED-y.md"));
    expect(() => writeFixed({ storeDir: store, lane: "y", owner: "edge-agent", note: "n" }))
      .toThrow(
        /already has a completion report/,
      );
  });

  it("double-claim of an unreadable claim file still fails loudly", () => {
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    const lane = join(store, "LANE-lock.md");
    writeFileSync(lane, "owner=other\n");
    chmodSync(lane, 0o000);
    try {
      expect(() => claimLane({ storeDir: store, lane: "lock", owner: "edge-agent" })).toThrow(
        /already claimed/,
      );
    } finally {
      chmodSync(lane, 0o600);
    }
  });
});

describe("projection edge branches", () => {
  it("unreadable claim file projects as unknown, never crashes", () => {
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    const lane = join(store, "LANE-dim.md");
    writeFileSync(lane, "owner=edge-agent\n");
    chmodSync(lane, 0o000);
    try {
      const rows = projectLanes({ storeDir: store, staleDays: 30, nowMs: NOW });
      expect(rows.map((r) => r.lane)).toContain("dim");
    } finally {
      chmodSync(lane, 0o600);
    }
  });
});

describe("identity + backend scaffolding edges", () => {
  it("gitCommonDirAbs throws on a non-repo directory", () => {
    expect(() => gitCommonDirAbs(root)).toThrow(/not a git repository/);
  });

  it("jsonl initStore is an accepted no-op scaffold", () => {
    expect(() => backendJsonl.initStore(join(root, "anywhere"))).not.toThrow();
  });

  it("claim and completion in a missing store rethrow the raw error", () => {
    const ghost = join(root, "no-such-store");
    expect(() => claimLane({ storeDir: ghost, lane: "x", owner: "edge-agent" })).toThrow(
      /ENOENT|no such file/,
    );
    expect(() => writeFixed({ storeDir: ghost, lane: "x", owner: "edge-agent", note: "n" }))
      .toThrow(
        /ENOENT|no such file/,
      );
  });

  it("applyGc leaves an orphan whose archive slot is already taken", () => {
    const stateRoot = join(root, "state");
    const store = join(root, "store");
    mkdirSync(store, { recursive: true });
    const gone = join(root, "vanished-repo");
    mkdirSync(join(stateRoot, "gone-proj"), { recursive: true });
    writeFileSync(
      join(stateRoot, "gone-proj", "project.json"),
      JSON.stringify({ kind: "path", repoPath: gone }),
    );
    mkdirSync(join(stateRoot, "archive"), { recursive: true });
    writeFileSync(join(stateRoot, "archive", "gone-proj"), "taken");
    const plan = planGc({
      storeDir: store,
      stateRoot: stateRoot,
      retention: RETENTION,
      nowMs: NOW,
    });
    expect(plan.orphans.map((o) => o.name)).toEqual(["gone-proj"]);
    expect(() =>
      applyGc({
        storeDir: store,
        stateRoot: stateRoot,
        backendName: "jsonl",
        retention: RETENTION,
        plan: plan,
      })
    ).not.toThrow();
  });
});
