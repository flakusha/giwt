// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Commit command — GPG-signed commit on current branch
 */

import { existsSync } from "fs";
import { resolve } from "path";
import { assertAuthorMatchesCommitter } from "../utils/author-guard";
import { ledgerDirOf, type WorktreeConfig } from "../utils/config";
import {
  gitSync,
  gitSyncQuiet,
  isolatedGitEnv,
  isProtected,
  stagedDependencyPaths,
} from "../utils/git";
import { assertGpgUnlocked } from "../utils/gpg";
import { appendCommitOutcome } from "../utils/ledger";
import { extractMessageInput, validateMessage } from "../utils/message";
import { log, outcomeLine, raw } from "../utils/output";
import { assertGitMutationAllowed } from "../vcs/guard";
export async function commit(
  args: string[],
  config: WorktreeConfig,
): Promise<void> {
  assertGitMutationAllowed({ settings: config.settings, where: "giwt commit" });
  const onProtected = args.includes("--on-protected");
  const noVerify = args.includes("--no-verify");

  // Block --no-verify when the repo has an identity gate installed.
  // The gate is the last-line check for commit-identity fabrication;
  // bypassing it with --no-verify would let a fabricated identity through.
  if (noVerify && existsSync(resolve(config.repoRoot, ".githooks", "identity-gate.sh"))) {
    log(
      "error",
      "--no-verify blocked: this repo has a commit-identity gate (.githooks/identity-gate.sh)",
    );
    raw("  The identity gate is the last-line check for commit-identity fabrication.");
    raw("  Commits must run through it — remove the gate first if you truly need to bypass.");
    process.exit(1);
  }
  const { rest, message: messageInput } = await extractMessageInput(
    args.filter((a) =>
      a !== "--on-protected" && a !== "--no-verify" && a !== "--allow-author-override"
    ),
  );
  const message = messageInput ?? rest.join(" ");

  const validation = validateMessage(message);
  if (!validation.ok) {
    log("error", `commit message rejected: ${validation.reason}`);
    log(
      "error",
      "usage: giwt commit -m \"<type>(scope): <description>\" | -F <file> | --message-file <file>",
    );
    log("error", "example: worktree commit -F - <<< \"fix(worktree): handle empty stdin\"");
    process.exit(1);
  }

  // Direct-commit guard: protected branches require an explicit opt-in.
  const currentBranch = gitSync(config.repoRoot, "branch", "--show-current") || "(detached)";
  if (isProtected(currentBranch, config.settings.branches.protected)) {
    if (!onProtected) {
      log("error", `refusing direct commit on protected branch '${currentBranch}'`);
      raw("  Re-run with --on-protected to commit directly (use worktrees for feature work)");
      process.exit(1);
    }
    log("warn", `direct commit on protected branch '${currentBranch}' (--on-protected)`);
  }

  // Verify agent credentials
  if (!config.agentGpgKeyId) {
    log("error", "AGENT_GPG_KEY_ID not set in .credentials.env");
    raw(
      "  Add AGENT_GPG_KEY_ID=<keyid> to .credentials.env (walked up from the repo root), then re-run",
    );
    process.exit(1);
  }

  if (!config.agentGpgName || !config.agentGpgEmail) {
    log("error", "AGENT_GPG_NAME/AGENT_GPG_EMAIL not set in .credentials.env");
    process.exit(1);
  }

  // Check for staged changes
  const staged = Bun.spawnSync(
    ["git", "diff", "--cached", "--quiet"],
    { stdout: "pipe", stderr: "pipe", cwd: config.repoRoot, env: isolatedGitEnv() },
  );
  if (staged.exitCode === 0) {
    log("error", "no staged changes");
    raw("  Stage files first: git add <files>");
    process.exit(1);
  }

  // Guard: dependency directories must never be committed.
  const stagedDepPaths = stagedDependencyPaths(config.repoRoot);
  if (stagedDepPaths.length > 0) {
    log("error", `refusing to commit dependency directory: ${stagedDepPaths.join(", ")}`);
    raw("  Unstage with: git restore --staged <path>");
    process.exit(1);
  }

  // Get author from git config
  const authorName = gitSyncQuiet(config.repoRoot, "config", "user.name");
  const authorEmail = gitSyncQuiet(config.repoRoot, "config", "user.email");

  if (!authorName || !authorEmail) {
    log("error", "git user.name/user.email not configured");
    raw("  Run: git config user.name 'Your Name' && git config user.email 'you@example.com'");
    outcomeLine(false, "no git identity configured");
    process.exit(1);
  }

  // Guard: refuse to commit when the repo-config author does not match the
  // maintainer identity from .credentials.env (see commit-wt.ts for rationale).
  assertAuthorMatchesCommitter({
    authorEmail,
    expectedEmail: config.agentGpgEmail,
    args,
    source: "commit",
  });

  // Verify GPG key is in the keyring AND unlocked. The helper exits 1 on
  // any of three failure modes with an actionable hint to gpg-unlock.
  assertGpgUnlocked(config.agentGpgKeyId);

  log("info", `Creating GPG-signed commit on '${currentBranch}'...`);
  // Static commit context rides the debug gate: the facts land in the run
  // record via beginRun anyway, and stdout stays payload + outcome line
  // (FEAT-one-line-outcome-contract-for-direct-cli-calls).
  log(
    "debug",
    "  Author:    " + authorName + " <" + authorEmail + ">\n"
      + "  Committer: " + authorName + " <" + authorEmail + "> (from repo config)\n"
      + "  GPG Key:   " + config.agentGpgKeyId.slice(0, 8) + "...\n"
      + "  Message:   " + (message.split("\n")[0] ?? ""),
  );

  const result = Bun.spawnSync(
    [
      "git",
      "-C",
      config.repoRoot,
      "-c",
      `user.signingkey=${config.agentGpgKeyId}`,
      "-c",
      "commit.gpgsign=true",
      "commit",
      "-S",
      // Hook bypass is opt-in: default runs the consuming repo's pre-commit
      // (git generates its own hook-scoped env, so isolatedGitEnv() here does
      // not starve the hook of toolchain context).
      ...(noVerify ? ["--no-verify"] : []),
      `--author=${authorName} <${authorEmail}>`,
      "-m",
      message,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: isolatedGitEnv(),
    },
  );

  if (result.exitCode !== 0) {
    log("error", `commit failed (exit ${result.exitCode})`);
    log("error", String(result.stderr.toString()).replace(/\n$/, ""));
    if (!noVerify) {
      raw(
        "  If the pre-commit hook is the blocker and you have already run the gate, re-run with --no-verify",
      );
    }
    outcomeLine(false, `commit failed (exit ${result.exitCode})`);
    process.exit(1);
  }

  // Verify signature
  const commitSha = gitSync(config.repoRoot, "rev-parse", "HEAD");
  const verify = Bun.spawnSync(
    ["git", "-C", config.repoRoot, "verify-commit", commitSha],
    { stdout: "pipe", stderr: "pipe", env: isolatedGitEnv() },
  );

  // Success line carries short-sha + subject — identical to the ledger
  // enrichment (ledger.ts appendCommitOutcome).
  const commitSubject = (message.split("\n")[0] ?? "").trim();
  if (verify.exitCode === 0) {
    log("success", `✅ ${commitSha.slice(0, 9)} ${commitSubject}`);
  } else {
    log("warn", "Commit created but signature verification failed");
  }
  // Outcome dispatch: the generic auto-append in index.ts recorded the
  // invocation; this records what landed (short SHA + subject).
  appendCommitOutcome(ledgerDirOf(config), "commit", currentBranch, commitSha, message);
  outcomeLine(true, `${commitSha.slice(0, 9)} ${commitSubject}`);
}
