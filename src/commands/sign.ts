// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { existsSync } from "fs";
import { resolve } from "path";
import { branchToPath, findWorktree } from "../utils/config";
import { gitConfigSet } from "../utils/config-writes";
import { assertGpgUnlocked } from "../utils/gpg";
import { log } from "../utils/output";
import { assertGitMutationAllowed } from "../vcs/guard";
import { configureJjSigning } from "./jj-signing";

export async function execute(
  args: string[],
  config: Awaited<ReturnType<typeof import("../index").loadConfig>>,
): Promise<void> {
  if (config.settings.vcs.backend !== "jj") {
    assertGitMutationAllowed({ settings: config.settings, where: "giwt sign" });
  }
  const branch = args[0];
  if (!branch) {
    log("error", "branch name required");
    log("error", "usage: giwt sign <branch>");
    process.exit(1);
  }

  if (config.settings.vcs.backend === "jj") {
    configureJjSigning({ config });
    return;
  }

  const dirName = branchToPath(branch);
  // Porcelain fallback for worktrees placed outside treeDir.
  const wtPath = findWorktree(branch, config) ?? resolve(config.treeDir, dirName);

  if (!existsSync(resolve(wtPath, ".git"))) {
    log("error", `no worktree found for branch '${branch}'`);
    process.exit(1);
  }

  // Safety: never configure signing on main repo root
  const realWt = resolve(wtPath);
  const realRoot = resolve(config.repoRoot);
  if (realWt === realRoot) {
    log("error", "refusing to configure signing on main repo root");
    process.exit(1);
  }

  if (!config.agentGpgKeyId) {
    log("warn", "AGENT_GPG_KEY_ID not set — skipping signing config");
    return;
  }

  // Verify GPG key is configured AND unlocked. The helper exits 1 on
  // any of three failure modes (invalid-key, key-not-in-keyring,
  // key-not-unlocked) with an actionable hint to gpg-unlock.
  assertGpgUnlocked(config.agentGpgKeyId);

  log("info", "Configuring GPG signing for worktree...");

  gitConfigSet({
    root: wtPath,
    entries: [
      { key: "commit.gpgsign", value: "true" },
      { key: "user.signingkey", value: config.agentGpgKeyId },
    ],
    reason: "gpg signing setup (giwt sign)",
  });

  log("success", `GPG signing enabled (key: ${config.agentGpgKeyId.slice(0, 8)}...)`);

  // Configure hooks
  const hooksDir = resolve(config.repoRoot, ".githooks");
  if (existsSync(hooksDir)) {
    gitConfigSet({
      root: wtPath,
      entries: [{ key: "core.hooksPath", value: hooksDir }],
      reason: "hooksPath install (giwt sign)",
    });
    log("success", "hooks configured");
  }
}
