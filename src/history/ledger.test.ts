// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectIdentity } from "../intercom/ids";
import { isolatedGitEnv } from "../utils/git";
import { scratchRoot } from "../utils/scratch-tmp";
import {
  crossRepoMatches,
  LEDGER_FILE,
  ledgerPath,
  readLedger,
  recordFingerprints,
} from "./ledger";

const temps: string[] = [];

function git(root: string, args: string[]): string {
  const result = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.toString();
}

function makeRepo(): string {
  const root = mkdtempSync(join(scratchRoot(), "giwt-ledger-"));
  temps.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "ledger@giwt.local"]);
  git(root, ["config", "user.name", "giwt ledger test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(root, "shared.txt"), "same content\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "shared work"]);
  return root;
}

let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(scratchRoot(), "giwt-ledger-state-"));
  temps.push(dir);
  path = join(dir, LEDGER_FILE);
});
afterEach(() => {
  for (const temp of temps.splice(0)) rmSync(temp, { recursive: true, force: true });
});

describe("cross-repo fingerprint ledger", () => {
  it("writes nothing while opt-in is off", () => {
    const repo = makeRepo();
    expect(recordFingerprints({ repoRoot: repo, path, enabled: false })).toBe(0);
    expect(existsSync(path)).toBe(false);
  });

  it("finds a cross-repo match without ever storing paths", () => {
    const first = makeRepo();
    const second = makeRepo();
    expect(recordFingerprints({
      repoRoot: first,
      path,
      project: projectIdentity(first).key,
      enabled: true,
    })).toBe(1);
    expect(recordFingerprints({
      repoRoot: second,
      path,
      project: projectIdentity(second).key,
      enabled: true,
    })).toBe(1);
    const records = readLedger(path);
    expect(records).toHaveLength(2);
    expect(records.every((r) => !JSON.stringify(r).includes("shared.txt"))).toBe(true);

    const matches = crossRepoMatches({ repoRoot: second, acrossDir: first, path });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.project).toBe(projectIdentity(first).key);
    expect(matches[0]?.sha).toBe(git(first, ["rev-parse", "HEAD"]).trim());
    expect(matches[0]?.localSha).toBe(git(second, ["rev-parse", "HEAD"]).trim());
    expect(matches[0]?.hash).toBe(records[0]?.hash);
    expect(projectIdentity(first).key).not.toBe(projectIdentity(second).key);
  });

  it("uses the state-root ledger and skips malformed lines", () => {
    const saved = process.env.GIWT_INTERCOM_STATE_DIR;
    process.env.GIWT_INTERCOM_STATE_DIR = dir;
    try {
      const rec = { v: 1 as const, project: "other", sha: "abc", hash: "def" };
      writeFileSync(ledgerPath(), `${JSON.stringify(rec)}\ngarbage\n`);
      expect(readLedger(ledgerPath())).toEqual([rec]);
      const repo = makeRepo();
      expect(recordFingerprints({ repoRoot: repo, enabled: true })).toBe(1);
      expect(readLedger(ledgerPath())).toHaveLength(2);
    } finally {
      if (saved === undefined) delete process.env.GIWT_INTERCOM_STATE_DIR;
      else process.env.GIWT_INTERCOM_STATE_DIR = saved;
    }
  });
});
