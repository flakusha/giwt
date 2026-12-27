// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement intake <bundle-file> [--principal <p>] [--machine <m>]
 * [--signature <sigfile>] [--require-signature]` — BUNDLE vector;
 * `--remote <name-or-url> <ref>` dispatches to placement-intake-fetch.
 * All
 * verification happens in quarantine scratch before any project-repo
 * write; success creates `incoming/<principal>-<head7>` + a worktree at
 * the configured placement, and appends one provenance line to
 * `<ledgerDir>/.incoming.jsonl` under the strict ledger lock.
 */

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { branchToPath, ledgerDirOf, type WorktreeConfig } from "../utils/config";
import { log, outcomeLine, raw } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { runFetchIntake } from "./placement-intake-fetch";
import {
  appendIntakeRecord,
  findReceivedId,
  incomingRecordPath,
  type IntakeRecord,
} from "./placement-intake-record";
import {
  IntakeReject,
  parseArgs,
  removeScratch,
  runGit,
  sanitizePrincipal,
  sha256File,
  type SignatureResult,
  verifyBundle,
  verifySignature,
} from "./placement-intake-verify";
import { bootstrapWorktree } from "./worktree-bootstrap";

import { runPatchIntake } from "./placement-intake-patch";

// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
/**
 * `giwt placement intake <bundle-file> [--principal <p>] [--machine <m>]
 * [--signature <sigfile>] [--require-signature]` — BUNDLE vector;
 * `--remote <name-or-url> <ref>` dispatches to placement-intake-fetch;
 * `--series <dir>` dispatches to placement-intake-patch. All
 * verification happens in quarantine scratch before any project-repo
 * write; success creates `incoming/<principal>-<head7>` + a worktree at
 * the configured placement, and appends one provenance line to
 * `<ledgerDir>/.incoming.jsonl` under the strict ledger lock.
 */

export const INTAKE_USAGE =
  "usage: giwt placement intake <bundle-file> [--principal <p>] [--machine <m>] [--signature <sigfile>] [--require-signature] | giwt placement intake --remote <name-or-url> <ref> [--principal <p>] [--machine <m>] | giwt placement intake --series <dir> [--base <ref>] [--principal <p>] [--machine <m>]";

/** Receive-side size cap: bundles above this are rejected before verify. */
export const INTAKE_CAP_BYTES = 512 * 1024 * 1024;

export async function runIntake(args: string[], config: WorktreeConfig): Promise<void> {
  const parsed = parseArgs(args);
  if (parsed === null) {
    log("error", INTAKE_USAGE);
    process.exitCode = 1;
    return;
  }
  if (parsed.remote !== undefined) return runFetchIntake(parsed, config);
  if (parsed.series !== undefined) return runPatchIntake(parsed, config);
  const bundlePath = resolve(parsed.bundle!);
  let size: number;
  try {
    if (!statSync(bundlePath).isFile()) throw new Error("not a file");
    size = statSync(bundlePath).size;
  } catch (e) {
    log(
      "error",
      `placement intake: cannot read bundle '${basename(bundlePath)}': ${(e as Error).message}`,
    );
    process.exitCode = 1;
    return;
  }

  const sha = await sha256File(bundlePath);
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
  const id = `inc_${ts}_${sha.slice(0, 12)}`;
  const ledgerDir = ledgerDirOf(config);
  const recordPath = incomingRecordPath(ledgerDir);
  const existing = findReceivedId(recordPath, sha);
  if (existing !== null) {
    raw(`${existing} already received`);
    return;
  }

  const stem = basename(bundlePath).replace(/\.[^.]*$/, "");
  const principal = sanitizePrincipal(parsed.principal ?? stem);
  const machine = parsed.machine ?? hostname();
  const rootRef = config.settings.branches.root;
  const ver = { bundle_verify: "failed", fsck: "failed", path_audit: "failed" };
  let headSha: string | null = null;
  let headRef: string | null = null;
  let baseSha: string | null = null;
  let staleBy: number | null = null;
  let sig: SignatureResult = { status: "absent" };
  let branch: string | null = null;
  let target: IntakeRecord["target"];

  const build = (state: string, reason: string | null): IntakeRecord => ({
    v: 1,
    id,
    received_at: new Date().toISOString(),
    received_by: `giwt intake (${hostname()}:${process.pid})`,
    source: {
      kind: "bundle",
      principal,
      machine,
      uri: `bundle:${basename(bundlePath)}`,
      bundle_sha256: sha,
      signature: {
        status: sig.status,
        ...(sig.signer !== undefined && { signer: sig.signer }),
        ...(sig.keyId !== undefined && { key_id: sig.keyId }),
      },
    },
    refs: {
      head: headSha,
      head_ref: branch,
      base_ref: rootRef,
      base_sha: baseSha,
      stale_by: staleBy,
    },
    verification: { ...ver, size_bytes: size },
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

  const scratch = mkdtempSync(join(scratchRoot(), "giwt-intake-"));
  try {
    if (size > INTAKE_CAP_BYTES) {
      reject(`bundle size ${size} bytes exceeds cap ${INTAKE_CAP_BYTES} bytes`);
      return;
    }
    const qDir = join(ledgerDir, "incoming", id);
    mkdirSync(qDir, { recursive: true });
    const qCopy = join(qDir, "bundle");
    copyFileSync(bundlePath, qCopy);

    try {
      const ok = verifyBundle({
        repoRoot: config.repoRoot,
        bundlePath: qCopy,
        scratch,
        mark: (stage) => {
          ver[stage] = "ok";
        },
      });
      headRef = ok.headRef;
      headSha = ok.headSha;
    } catch (e) {
      if (e instanceof IntakeReject) {
        if (e.stage === "bundle_verify" || e.stage === "fsck" || e.stage === "path_audit") {
          ver[e.stage] = "failed";
        }
        reject(e.message);
        return;
      }
      throw e;
    }

    if (parsed.signature !== undefined) {
      const sigPath = resolve(parsed.signature);
      if (!existsSync(sigPath)) {
        sig = { status: "failed" };
        reject(`signature file not found: ${basename(sigPath)}`);
        return;
      }
      sig = verifySignature(sigPath, qCopy);
      if (sig.status === "failed") {
        reject("signature verification failed");
        return;
      }
    } else if (parsed.requireSignature) {
      reject("signature required but absent");
      return;
    }

    branch = `incoming/${principal}-${headSha!.slice(0, 7)}`;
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
      const fetched = runGit(config.repoRoot, [
        "fetch",
        "-q",
        qCopy,
        `${headRef!}:refs/heads/${branch}`,
      ]);
      if (fetched.code !== 0) {
        reject(`fetch into project failed: ${fetched.err || "unknown error"}`);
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
    const mb = runGit(config.repoRoot, ["merge-base", headSha!, rootRev.out]);
    if (mb.code !== 0 || mb.out === "") {
      rollback();
      reject(`diverged history: no merge-base with ${rootRef}`);
      return;
    }
    baseSha = mb.out;
    const count = runGit(config.repoRoot, ["rev-list", "--count", `${baseSha}..${rootRev.out}`]);
    staleBy = Number.parseInt(count.out || "0", 10) || 0;
    if (staleBy > 0) {
      log("warn", `bundle base is stale by ${staleBy} commit(s) vs ${rootRef} — landing anyway`);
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
