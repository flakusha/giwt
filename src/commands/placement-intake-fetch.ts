// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement intake --remote <name-or-url> <ref> [--principal <p>]
 * [--machine <m>]` — FETCH vector. Mirrors the bundle flow's stages:
 * quarantine scratch fetch + fsck + path audit (nothing touches the
 * project repo), then project fetch to `incoming/<principal>-<head7>`,
 * stale/diverged check vs the root ref, worktree at the configured
 * placement, and one provenance record under the ledger lock.
 *
 * Decisions (plan §2.2):
 * - Redaction: `scheme://user[:pass]@host/path?query#frag` ->
 *   `scheme://host/path`. scp-like (`git@host:path`) and plain paths
 *   pass unchanged apart from any `?query`/`#frag` suffix; the raw URL
 *   (which may carry credentials) is never persisted — only the
 *   redacted form lands in `fetch.json` and provenance.
 * - Default principal: `--principal`, else the named-remote name, else
 *   the URL hostname, else the path basename (sans `.git`), else
 *   "unknown" — then sanitizePrincipal.
 * - `verification.bundle_verify` is "skipped" (no bundle exists);
 *   fsck/path_audit carry the stages actually run. `size_bytes` is the
 *   scratch pack size (`git count-objects -v` size-pack, KiB->bytes),
 *   0 if unavailable.
 * - Usage/network/resolve failures BEFORE a head resolves: exit 1, no
 *   record. Once a head resolves, verify/diverged/path rejects append
 *   a rejected record (kind fetch), mirroring the bundle flow.
 */

import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { branchToPath, ledgerDirOf, type WorktreeConfig } from "../utils/config";
import { log, outcomeLine, raw } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import {
  defaultPrincipal,
  findFetchReceivedId,
  redactRemoteUri,
} from "./placement-intake-fetch-util";
import {
  appendIntakeRecord,
  incomingRecordPath,
  type IntakeRecord,
} from "./placement-intake-record";
import {
  auditTree,
  IntakeReject,
  type Parsed,
  removeScratch,
  runGit,
  sanitizePrincipal,
} from "./placement-intake-verify";
import { bootstrapWorktree } from "./worktree-bootstrap";

export { redactRemoteUri };

export async function runFetchIntake(parsed: Parsed, config: WorktreeConfig): Promise<void> {
  const remoteArg = parsed.remote!;
  const refArg = parsed.ref!;
  const named = runGit(config.repoRoot, ["remote", "get-url", remoteArg]);
  const url = named.code === 0 && named.out !== "" ? named.out : remoteArg;
  const redacted = redactRemoteUri(url);
  const uri = `remote:${redacted}`;

  const fetchRef = refArg === "HEAD" || refArg.startsWith("refs/")
    ? refArg
    : `refs/heads/${refArg}`;
  if (fetchRef !== "HEAD") {
    const fmt = runGit(config.repoRoot, ["check-ref-format", fetchRef]);
    if (fmt.code !== 0) {
      log("error", `placement intake: unsafe refname: ${fetchRef}`);
      process.exitCode = 1;
      return;
    }
  }

  const principal = sanitizePrincipal(
    parsed.principal ?? defaultPrincipal(remoteArg, url, named.code === 0),
  );
  const machine = parsed.machine ?? hostname();
  const rootRef = config.settings.branches.root;
  const ledgerDir = ledgerDirOf(config);
  const recordPath = incomingRecordPath(ledgerDir);
  const ver = { bundle_verify: "skipped", fsck: "failed", path_audit: "failed" };
  let headSha: string | null = null;
  let baseSha: string | null = null;
  let staleBy: number | null = null;
  let sizeBytes = 0;
  let branch: string | null = null;
  let target: IntakeRecord["target"];
  let id = "";

  const build = (state: string, reason: string | null): IntakeRecord => ({
    v: 1,
    id,
    received_at: new Date().toISOString(),
    received_by: `giwt intake (${hostname()}:${process.pid})`,
    source: {
      kind: "fetch",
      principal,
      machine,
      uri,
      bundle_sha256: null,
      signature: { status: "absent" },
    },
    refs: {
      head: headSha,
      head_ref: branch,
      base_ref: rootRef,
      base_sha: baseSha,
      stale_by: staleBy,
    },
    verification: { ...ver, size_bytes: sizeBytes },
    ...(target !== undefined && { target }),
    state,
    reject_reason: reason,
  });

  const reject = (reason: string): void => {
    if (!appendIntakeRecord({ record: build("rejected", reason), ledgerDir, recordPath })) {
      log("error", `placement intake rejected: ${reason} (provenance append also failed)`);
    } else {
      log("error", `placement intake rejected: ${reason}`);
    }
    process.exitCode = 1;
  };

  const scratch = mkdtempSync(join(scratchRoot(), "giwt-intake-fetch-"));
  try {
    const init = runGit(scratch, ["init", "-q"]);
    if (init.code !== 0) {
      log("error", `placement intake: scratch init failed: ${init.err || "unknown error"}`);
      process.exitCode = 1;
      return;
    }
    const fetched = runGit(scratch, ["fetch", "-q", url, `${fetchRef}:refs/heads/intake-head`]);
    if (fetched.code !== 0) {
      const detail = fetched.err || "unknown error";
      log("error", `placement intake: fetch from '${redacted}' failed: ${detail}`);
      process.exitCode = 1;
      return;
    }
    const headRev = runGit(scratch, ["rev-parse", "--verify", "refs/heads/intake-head^{commit}"]);
    if (headRev.code !== 0 || headRev.out === "") {
      log("error", `placement intake: cannot resolve head for ref '${refArg}'`);
      process.exitCode = 1;
      return;
    }
    headSha = headRev.out;

    const existing = findFetchReceivedId(recordPath, headSha, uri);
    if (existing !== null) {
      raw(`${existing} already received`);
      return;
    }

    const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
    id = `inc_${ts}_${headSha.slice(0, 12)}`;
    const qDir = join(ledgerDir, "incoming", id);
    mkdirSync(qDir, { recursive: true });
    writeFileSync(
      join(qDir, "fetch.json"),
      `${JSON.stringify({ ref: fetchRef, head_sha: headSha, remote: redacted }, null, 2)}\n`,
    );

    const counts = runGit(scratch, ["count-objects", "-v"]);
    const packKiB = Number.parseInt(counts.out.match(/size-pack:\s*(\d+)/)?.[1] ?? "0", 10) || 0;
    sizeBytes = packKiB * 1024;

    try {
      const fsck = runGit(scratch, ["fsck", "--strict", headSha]);
      if (fsck.code !== 0) {
        const first = (fsck.err || fsck.out).split("\n").filter(Boolean).slice(0, 3).join("; ");
        throw new IntakeReject("fsck", `fsck failed: ${first || "unknown error"}`);
      }
      ver.fsck = "ok";
      auditTree(scratch, headSha);
      ver.path_audit = "ok";
    } catch (e) {
      if (e instanceof IntakeReject) {
        if (e.stage === "fsck" || e.stage === "path_audit") ver[e.stage] = "failed";
        reject(e.message);
        return;
      }
      throw e;
    }

    branch = `incoming/${principal}-${headSha.slice(0, 7)}`;
    const pre = runGit(config.repoRoot, ["rev-parse", "--verify", `refs/heads/${branch}`]);
    const preSha = pre.code === 0 ? pre.out : "";
    if (preSha !== "" && preSha !== headSha) {
      reject(`branch ${branch} already exists with a different head`);
      return;
    }
    let createdRef = false;
    const rollback = () => {
      if (createdRef) runGit(config.repoRoot, ["update-ref", "-d", `refs/heads/${branch}`]);
    };
    if (preSha === "") {
      const into = runGit(config.repoRoot, [
        "fetch",
        "-q",
        url,
        `${fetchRef}:refs/heads/${branch}`,
      ]);
      if (into.code !== 0) {
        reject(`fetch into project failed: ${into.err || "unknown error"}`);
        return;
      }
      createdRef = true;
    }

    const rootRev = runGit(config.repoRoot, ["rev-parse", "--verify", `${rootRef}^{commit}`]);
    if (rootRev.code !== 0) {
      rollback();
      reject(`base ref '${rootRef}' not found in project repo`);
      return;
    }
    const mb = runGit(config.repoRoot, ["merge-base", headSha, rootRev.out]);
    if (mb.code !== 0 || mb.out === "") {
      rollback();
      reject(`diverged history: no merge-base with ${rootRef}`);
      return;
    }
    baseSha = mb.out;
    const count = runGit(config.repoRoot, ["rev-list", "--count", `${baseSha}..${rootRev.out}`]);
    staleBy = Number.parseInt(count.out || "0", 10) || 0;
    if (staleBy > 0) {
      log("warn", `fetch base is stale by ${staleBy} commit(s) vs ${rootRef} — landing anyway`);
    }

    const wtPath = resolve(config.treeDir, branchToPath(branch));
    if (existsSync(wtPath)) {
      rollback();
      log("error", `placement intake: worktree path already exists: ${wtPath}`);
      reject(`worktree path already exists for branch ${branch}`);
      return;
    }
    const rel = relative(config.repoRoot, config.treeDir);
    const placement = !rel.startsWith("..")
      ? "repo-tree"
      : dirname(resolve(config.treeDir)) === dirname(resolve(config.repoRoot))
      ? "sibling"
      : "absolute";
    target = { branch, worktree_path: relative(config.repoRoot, wtPath), placement };

    await bootstrapWorktree({
      config,
      wtPath,
      branch,
      hooksReason: "hooksPath install (giwt placement intake)",
    });

    if (!appendIntakeRecord({ record: build("worktree-created", null), ledgerDir, recordPath })) {
      log("error", `placement intake: worktree created at ${wtPath} but provenance append failed`);
      process.exitCode = 1;
      return;
    }
    outcomeLine(true, `placement intake ${id} -> ${branch} at ${wtPath}`);
  } finally {
    removeScratch(scratch);
  }
}
