// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Agent commit command — GPG-signed commit from worktree
 */

import { existsSync } from "fs";
import { resolve } from "path";
import { assertAuthorMatchesCommitter } from "../utils/author-guard";
import { branchToPath, findWorktree, ledgerDirOf, type WorktreeConfig } from "../utils/config";
import { credentials } from "../utils/credentials";
import {
  loadCredentialsFile,
  parseCredentialsArgs,
  resolveCredentialsFileFromEnvOrFlag,
} from "../utils/credentials-file";
import { gitSyncQuiet, isolatedGitEnv, isProtected, stagedDependencyPaths } from "../utils/git";
import { appendCoAuthorTrailers, parseAuthorString } from "../utils/git-identity";
import { assertGpgUnlocked } from "../utils/gpg";
import { appendCommitOutcome } from "../utils/ledger";
import { extractMessageInput, validateMessage } from "../utils/message";
import { log, outcomeLine, raw } from "../utils/output";
import { assertGitMutationAllowed } from "../vcs/guard";

export async function commitWt(
  args: string[],
  config: WorktreeConfig,
): Promise<void> {
  assertGitMutationAllowed({ settings: config.settings, where: "giwt commit-wt" });
  const parsedArgs = parseCredentialsArgs(args);
  const onProtected = args.includes("--on-protected");
  const noVerify = args.includes("--no-verify");

  // Block --no-verify when the repo has an identity gate installed.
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
    parsedArgs.rest.filter((a: string) =>
      a !== "--on-protected" && a !== "--no-verify" && a !== "--allow-author-override"
    ),
  );
  const [branch, ...messageParts] = rest;
  const message = messageInput ?? messageParts.join(" ");

  if (!branch) {
    log("error", "branch required");
    log(
      "error",
      "usage: giwt commit-wt <branch> -m \"<message>\" | -F <file> | --message-file <file>",
    );
    process.exit(1);
  }

  const validation = validateMessage(message);
  if (!validation.ok) {
    log("error", `commit message rejected: ${validation.reason}`);
    raw("  Example: giwt commit-wt <branch> -F - <<< \"fix(worktree): handle empty stdin\"");
    process.exit(1);
  }

  // Protected branches have no worktree — a direct commit in the main
  // checkout requires an explicit --on-protected opt-in.
  let wtPath: string;
  if (isProtected(branch, config.settings.branches.protected)) {
    if (!onProtected) {
      log("error", `cannot commit-wt on protected branch '${branch}'`);
      raw("  Re-run with --on-protected to commit directly in the main checkout");
      process.exit(1);
    }
    const checkoutBranch = gitSyncQuiet(config.repoRoot, "branch", "--show-current");
    if (checkoutBranch !== branch) {
      log("error", `main checkout is on '${checkoutBranch ?? "(detached)"}', not '${branch}'`);
      raw(
        `  Next: check out '${branch}' in the main checkout first, or commit on the current branch instead.`,
      );
      process.exit(1);
    }
    log("warn", `direct commit on protected branch '${branch}' (--on-protected)`);
    wtPath = config.repoRoot;
  } else {
    if (onProtected) {
      log("error", `--on-protected given but '${branch}' is not a protected branch`);
      raw("  Next: drop --on-protected to commit in the worktree, or name a protected branch.");
      process.exit(1);
    }
    // Porcelain fallback: a worktree placed outside treeDir (mid-migration
    // window) is still found; fast-path string kept for the not-found error.
    wtPath = findWorktree(branch, config) ?? resolve(config.treeDir, branchToPath(branch));
  }

  if (!existsSync(resolve(wtPath, ".git"))) {
    log("error", `worktree not found for branch '${branch}'`);
    raw(
      `  Next: create it with 'giwt new-branch ${branch} [base]', or check the spelling against 'giwt list'.`,
    );
    process.exit(1);
  }

  // Check staged changes — git diff --quiet exits 1 when differences exist
  const diffResult = Bun.spawnSync(
    ["git", "-C", wtPath, "diff", "--cached", "--quiet"],
    { stdout: "pipe", stderr: "pipe", env: isolatedGitEnv() },
  );
  if (diffResult.exitCode === 0) {
    // Exit 0 = no staged changes
    log("error", `no staged changes in worktree '${branch}'`);
    raw(`  Stage files first: cd ${wtPath} && git add <files>`);
    outcomeLine(false, "no staged changes");
    process.exit(1);
  }

  // Guard: dependency directories must never be committed.
  const stagedDepPaths = stagedDependencyPaths(wtPath);
  if (stagedDepPaths.length > 0) {
    log("error", `refusing to commit dependency directory: ${stagedDepPaths.join(", ")}`);
    raw("  Unstage with: git restore --staged <path>");
    outcomeLine(false, "dependency directory staged");
    process.exit(1);
  }

  // Load optional credentials file (flag or env).
  let credsFile: ReturnType<typeof loadCredentialsFile> | undefined;
  const cfPath = resolveCredentialsFileFromEnvOrFlag(parsedArgs.credentialsFile);
  if (cfPath) {
    try {
      credsFile = loadCredentialsFile(cfPath);
    } catch (e) {
      log("error", String(e instanceof Error ? e.message : e));
      process.exit(1);
    }
  }
  const coAuthors = [...parsedArgs.coAuthors, ...(credsFile?.coAuthors ?? [])];
  const authorOverride = parsedArgs.author ?? credsFile?.author;

  // Verify credentials
  if (!credentials.found) {
    log("error", "AGENT_GPG_KEY_ID/NAME/EMAIL not set — check .credentials.env");
    raw(
      "  Next: add AGENT_GPG_KEY_ID/NAME/EMAIL to .credentials.env (walked up from the repo root), then re-run.",
    );
    outcomeLine(false, "credentials missing");
    process.exit(1);
  }

  // Get author from worktree's local git config, overridden by flags/creds.
  let authorName = gitSyncQuiet(wtPath, "config", "user.name");
  let authorEmail = gitSyncQuiet(wtPath, "config", "user.email");
  if (authorOverride) {
    const p = parseAuthorString(authorOverride);
    if (p) {
      authorName = p.name;
      authorEmail = p.email;
    }
  }

  if (!authorName || !authorEmail) {
    log("error", "worktree user.name/user.email not configured");
    raw(`  Run: giwt sign ${branch}`);
    outcomeLine(false, "no git identity configured");
    process.exit(1);
  }

  // Guard: refuse to commit when the repo-config author does not match the
  // maintainer identity from .credentials.env. GPG signing validates the
  // committer, not the author — a tampered repo config would silently
  // rewrite authorship while the signature stays valid. Compared against
  // config.agentGpgEmail (resolved from the repo being committed to), not
  // the import-time credentials module — same as commit.ts/merge.ts.
  assertAuthorMatchesCommitter({
    authorEmail,
    expectedEmail: config.agentGpgEmail ?? "",
    args,
    source: "commit",
  });

  // Verify GPG key is in the keyring AND unlocked. The helper exits 1 on
  // any of three failure modes with an actionable hint to gpg-unlock.
  assertGpgUnlocked(credentials.keyId);

  log("info", `Creating GPG-signed commit in '${branch}'...`);
  // Static commit context rides the debug gate — same as commit.ts: the
  // facts land in the run record, stdout keeps payload + outcome line.
  log(
    "debug",
    "  Author:    " + authorName + " <" + authorEmail + ">\n"
      + "  Committer: " + authorName + " <" + authorEmail + "> (from repo config)\n"
      + "  GPG Key:   " + credentials.keyId.slice(0, 8) + "...\n"
      + "  Message:   " + (message.split("\n")[0] ?? ""),
  );

  const finalMessage = appendCoAuthorTrailers(message, coAuthors);

  // Execute commit. By default the consuming repo's pre-commit hook runs
  // (git honours core.hooksPath itself); --no-verify is an explicit opt-out.
  // isolatedGitEnv() stripping GIT_*/harness vars does not starve the hook:
  // git generates its own hook-scoped environment when it invokes pre-commit.
  const commitArgs = [
    "git",
    "-C",
    wtPath,
    "-c",
    `user.signingkey=${credentials.keyId}`,
    "-c",
    "commit.gpgsign=true",
    "commit",
    "-S",
    ...(noVerify ? ["--no-verify"] : []),
    `--author=${authorName} <${authorEmail}>`,
    "-m",
    finalMessage,
  ];
  const commitEnv = {
    ...isolatedGitEnv(),
    GIT_AUTHOR_NAME: authorName ?? "",
    GIT_AUTHOR_EMAIL: authorEmail ?? "",
    GIT_COMMITTER_NAME: authorName ?? "",
    GIT_COMMITTER_EMAIL: authorEmail ?? "",
  };
  const result = Bun.spawnSync(commitArgs, {
    stdout: "pipe",
    stderr: "pipe",
    env: commitEnv,
  });

  if (result.exitCode !== 0) {
    log("error", `commit failed (exit ${result.exitCode})`);
    const stderrTail = String(result.stderr.toString()).replace(/\n$/, "");
    const lines = stderrTail.split("\n");
    log("error", lines.slice(-20).join("\n"));
    if (!noVerify) {
      raw("  Rejected by a commit hook? Re-run with --no-verify to skip it (explicit opt-in)");
    }
    outcomeLine(false, `commit failed (exit ${result.exitCode})`);
    process.exit(1);
  }

  // Verify signature
  const verify = Bun.spawnSync(
    ["git", "-C", wtPath, "log", "--show-signature", "-1"],
    { stdout: "pipe", stderr: "pipe", env: isolatedGitEnv() },
  );
  const output = verify.stdout.toString();

  // Success line carries short-sha + subject — identical to the ledger
  // enrichment (appendCommitOutcome); the old multi-line git-log dump
  // moved to the run record's noise budget.
  const commitSha = gitSyncQuiet(wtPath, "rev-parse", "HEAD") ?? "";
  const commitSubject = (finalMessage.split("\n")[0] ?? "").trim();
  if (output.includes("Good signature")) {
    log("success", `✅ ${commitSha.slice(0, 9)} ${commitSubject}`);
  } else {
    log("warn", "Commit created but signature verification unclear");
  }
  // Outcome dispatch: the generic auto-append in index.ts recorded the
  // invocation; this records what landed (short SHA + subject).
  appendCommitOutcome(ledgerDirOf(config), "commit-wt", branch, commitSha, message);
  outcomeLine(true, `${commitSha.slice(0, 9)} ${commitSubject}`);
}
