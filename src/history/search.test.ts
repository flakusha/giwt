// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Real-patch-id fixtures for `giwt history search`: every commit is made in
 * a scratch repo (removed in afterEach) with isolatedGitEnv() for child git,
 * so the assertions exercise git's stable patch-id and the rename-tolerant
 * fingerprint, not a stubbed helper.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isolatedGitEnv } from "../utils/git";
import { scratchRoot } from "../utils/scratch-tmp";
import { batchPatchIds } from "./patch-ids";
import { searchHistory } from "./search";

const temps: string[] = [];

function git(root: string, args: string[]): string {
  const result = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

function commitAll(root: string, message: string): string {
  git(root, ["add", "-A"]);
  git(root, ["commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]).trim();
}

function write({ root, rel, text }: { root: string; rel: string; text: string; }): void {
  writeFileSync(join(root, rel), text);
}

function makeRepo(): string {
  const root = mkdtempSync(join(scratchRoot(), "giwt-history-search-"));
  temps.push(root);
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  return root;
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeCherryPickFixture(): {
  root: string;
  source: string;
  replay: string;
  patchId: string;
} {
  const root = makeRepo();
  write({ root, rel: "base.txt", text: "base\n" });
  const base = commitAll(root, "base");
  git(root, ["branch", "base-mark"]);
  git(root, ["checkout", "-qb", "target", base]);
  write({ root, rel: "shared.txt", text: "shared change\n" });
  const source = commitAll(root, "shared change");
  const patchId = batchPatchIds(root, [source]).get(source);
  if (patchId === undefined) throw new Error("fixture commit has no patch-id");
  git(root, ["checkout", "-qb", "topic", "base-mark"]);
  git(root, ["cherry-pick", "-n", source]);
  const replay = commitAll(root, "replayed change");
  return { root, source, replay, patchId };
}

describe("searchHistory: stable patch-id path", () => {
  test("a patch-id query finds both the source and its cherry-picked twin", () => {
    const { root, source, replay, patchId } = makeCherryPickFixture();
    const hits = searchHistory({ repoRoot: root, query: patchId });
    expect(hits.map((hit) => hit.match)).toEqual(["patch-id", "patch-id"]);
    expect(hits.map((hit) => hit.sha).sort()).toEqual([source, replay].sort());
    expect(hits.find((hit) => hit.sha === replay)?.subject).toBe("replayed change");
  });

  test("a commit query finds its patch-id twin even with a different subject", () => {
    const { root, source, replay } = makeCherryPickFixture();
    const hits = searchHistory({ repoRoot: root, query: source });
    expect(hits.filter((hit) => hit.match === "patch-id").map((hit) => hit.sha).sort())
      .toEqual([source, replay].sort());
  });
});

const MIGRATION_040 = `// Migration: 040_messages_idempotency_unique
CREATE UNIQUE INDEX uq_messages_idempotency_enforced ON messages(idempotency_key);
`;

describe("searchHistory: rename-insensitive fingerprint path", () => {
  test("a drifted re-add is found by fingerprint although patch-ids differ", () => {
    const root = makeRepo();
    write({ root, rel: "base.txt", text: "base\n" });
    const base = commitAll(root, "base");
    mkdirSync(join(root, "migrations"));
    write({ root, rel: "migrations/040_messages_idempotency_unique.ts", text: MIGRATION_040 });
    const landed = commitAll(root, "040 migration landed");
    git(root, ["checkout", "-qb", "topic", base]);
    mkdirSync(join(root, "migrations"));
    write({
      root,
      rel: "migrations/045_messages_idempotency_unique.ts",
      text: "// Migration: 045_messages_idempotency_unique\n"
        + "CREATE UNIQUE INDEX uq_messages_idempotency_enforced ON messages(idempotency_key);\n",
    });
    const drifted = commitAll(root, "045 migration drifted");

    const ids = batchPatchIds(root, [landed, drifted]);
    expect(ids.get(landed)).not.toBe(ids.get(drifted));

    const hits = searchHistory({ repoRoot: root, query: drifted });
    expect(hits).toContainEqual({
      sha: landed,
      subject: "040 migration landed",
      match: "fingerprint",
    });
  });
});

describe("searchHistory: fuzzy subject path", () => {
  test("a mistyped subject query matches without inventing patch-id hits", () => {
    const root = makeRepo();
    write({ root, rel: "base.txt", text: "base\n" });
    commitAll(root, "base");
    write({ root, rel: "feature.txt", text: "feature\n" });
    const subject = "feat(db): enforce message idempotency";
    const sha = commitAll(root, subject);

    const hits = searchHistory({ repoRoot: root, query: "idempotncy" });
    expect(hits).toContainEqual({ sha, subject, match: "subject" });
    expect(hits.every((hit) => hit.match === "subject")).toBe(true);

    const words = searchHistory({ repoRoot: root, query: "idempotency enforce" });
    expect(words).toContainEqual({ sha, subject, match: "subject" });
  });
});
