// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `placement intake` non-`IntakeReject` propagation: verifyBundle only ever
 * throws `IntakeReject` by construction, so the rethrow seam in runIntake
 * is exercised via a module mock in this isolated file (bun hoists
 * mock.module; other suites import the real module in their own files).
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";

class StubReject extends Error {
  readonly stage = "fsck" as const;
}

mock.module("./placement-intake-verify", () => ({
  IntakeReject: StubReject,
  parseArgs: (args: string[]) => ({ bundle: args[0] ?? "", requireSignature: false }),
  sanitizePrincipal: (s: string) => s,
  sha256File: async () => "0".repeat(64),
  removeScratch: () => {},
  runGit: () => ({ code: 0, out: "", err: "" }),
  verifyBundle: () => {
    throw new Error("boom-verify");
  },
  verifySignature: () => ({ status: "absent" }),
}));

import { placement } from "./placement";

afterEach(() => {
  process.exitCode = 0;
});

describe("placement intake (verify throw)", () => {
  test("non-IntakeReject errors from verify propagate (scratch cleaned)", async () => {
    const root = mkdtempSync(join(scratchRoot(), "giwt-intake-throw-"));
    const treeDir = join(root, "tree");
    mkdirSync(treeDir, { recursive: true });
    const bundle = join(root, "dummy.bundle");
    writeFileSync(bundle, "bytes\n");
    try {
      const config = {
        repoRoot: root,
        worktreeRoot: root,
        treeDir,
        settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
      };
      await expect(placement(["intake", bundle], config)).rejects.toThrow("boom-verify");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
