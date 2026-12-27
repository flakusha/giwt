// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement intake --series <dir> [--base <ref>]` — PATCH-SERIES:
 * quarantine `*.patch`, audit paths, `git am` in a throwaway worktree,
 * then register `incoming/<principal>-<head7>` + provenance record.
 */

import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { branchToPath, ledgerDirOf, type WorktreeConfig } from "../utils/config";
import { log, outcomeLine, raw } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import {
  appendIntakeRecord,
  findReceivedId,
  incomingRecordPath,
  type IntakeRecord,
} from "./placement-intake-record";
import { type Parsed, runGit, sanitizePrincipal, sha256File } from "./placement-intake-verify";
import { bootstrapWorktree } from "./worktree-bootstrap";

export const PATCH_SERIES_CAP_BYTES = 64 * 1024 * 1024;

export function auditPatchText(text: string): string | null {
  for (const line of text.split("\n")) {
    let p: string | null = null;
    if (line.startsWith("+++ ") || line.startsWith("--- ")) {
      const rawTok = line.slice(4).trim().split(/\s+/)[0] ?? "";
      if (rawTok === "/dev/null") continue;
      p = rawTok.replace(/^[ab]\//, "");
    } else {
      const m = line.match(/^(?:rename|copy) (?:from|to) (.+)$/);
      if (m) p = m[1]!.trim().replace(/^"|"$/g, "");
    }
    if (
      p !== null && p !== "" && p !== "/dev/null"
      && (p.startsWith("/") || /^[a-zA-Z]:/.test(p) || p.split("/").includes(".."))
    ) return p;
  }
  return null;
}

export async function runPatchIntake(parsed: Parsed, config: WorktreeConfig): Promise<void> {
  const seriesDir = resolve(parsed.series!);
  let names: string[];
  try {
    if (!statSync(seriesDir).isDirectory()) throw new Error("not a directory");
    names = readdirSync(seriesDir)
      .filter((n) => n.endsWith(".patch") && statSync(join(seriesDir, n)).isFile())
      .sort();
  } catch (e) {
    log(
      "error",
      `placement intake: cannot read series dir '${basename(seriesDir)}': ${(e as Error).message}`,
    );
    process.exitCode = 1;
    return;
  }
  if (names.length === 0) {
    log("error", `placement intake: no .patch files in series dir '${basename(seriesDir)}'`);
    process.exitCode = 1;
    return;
  }
  const totalBytes = names.reduce((sum, n) => sum + statSync(join(seriesDir, n)).size, 0);
  // Series hash: sha256 over concatenated per-patch sha256 hexes, sorted order.
  const perFile: string[] = [];
  for (const n of names) perFile.push(await sha256File(join(seriesDir, n)));
  const seriesSha = createHash("sha256").update(perFile.join(""), "utf8").digest("hex");
  const ts = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
  const id = `inc_${ts}_${seriesSha.slice(0, 12)}`;
  const ledgerDir = ledgerDirOf(config), recordPath = incomingRecordPath(ledgerDir);
  const existing = findReceivedId(recordPath, seriesSha);
  if (existing !== null) {
    raw(`${existing} already received`);
    return;
  }

  const fromName = /^From:\s*(.+?)\s*(?:<.*>)?$/m.exec(
    readFileSync(join(seriesDir, names[0]!), "utf8"),
  )?.[1];
  const principal = sanitizePrincipal(parsed.principal ?? fromName ?? "unknown");
  const machine = parsed.machine ?? hostname(), rootRef = config.settings.branches.root;
  const baseRef = parsed.base ?? rootRef;
  const ver = { bundle_verify: "skipped", fsck: "skipped", path_audit: "failed" };
  let headSha: string | null = null, baseSha: string | null = null;
  let staleBy: number | null = null, appliedTree: string | null = null;
  let branch: string | null = null, target: IntakeRecord["target"];

  const build = (state: string, reason: string | null): IntakeRecord => ({
    v: 1,
    id,
    received_at: new Date().toISOString(),
    received_by: `giwt intake (${hostname()}:${process.pid})`,
    source: {
      kind: "patch-series",
      principal,
      machine,
      uri: `series:${basename(seriesDir)}`,
      bundle_sha256: null,
      series_sha256: seriesSha,
      signature: { status: "absent" },
    },
    refs: {
      head: headSha,
      head_ref: branch,
      base_ref: baseRef,
      base_sha: baseSha,
      stale_by: staleBy,
    },
    verification: {
      ...ver,
      size_bytes: totalBytes,
      ...(appliedTree && { applied_tree: appliedTree }),
    },
    ...(target !== undefined && { target }),
    state,
    reject_reason: reason,
  });
  const reject = (reason: string): void => {
    const ok = appendIntakeRecord({ record: build("rejected", reason), ledgerDir, recordPath });
    log(
      "error",
      `placement intake rejected: ${reason}${ok ? "" : " (provenance append also failed)"}`,
    );
    process.exitCode = 1;
  };

  if (totalBytes > PATCH_SERIES_CAP_BYTES) {
    reject(`series size ${totalBytes} bytes exceeds cap ${PATCH_SERIES_CAP_BYTES} bytes`);
    return;
  }
  const qDir = join(ledgerDir, "incoming", id);
  mkdirSync(qDir, { recursive: true });
  const qPatches = names.map((n) => join(qDir, n));
  for (const q of qPatches) copyFileSync(join(seriesDir, basename(q)), q);
  for (let i = 0; i < names.length; i++) {
    const bad = auditPatchText(readFileSync(qPatches[i]!, "utf8"));
    if (bad !== null) {
      reject(`path audit: unsafe path '${bad}' in patch '${names[i]}'`);
      return;
    }
  }
  ver.path_audit = "ok";

  const baseRev = runGit(config.repoRoot, ["rev-parse", "--verify", `${baseRef}^{commit}`]);
  if (baseRev.code !== 0) {
    reject(`base ref '${baseRef}' not found in project repo`);
    return;
  }
  baseSha = baseRev.out;

  const scratch = mkdtempSync(join(scratchRoot(), "giwt-intake-patch-")),
    scratchWt = join(scratch, "wt");
  const tempBranch = `incoming-tmp/${seriesSha.slice(0, 12)}`, tempRef = `refs/heads/${tempBranch}`;
  let createdFinal = false;
  const rollbackFinal = (): void => {
    if (createdFinal && branch) {
      runGit(config.repoRoot, ["update-ref", "-d", `refs/heads/${branch}`]);
    }
  };
  try {
    const mkRef = runGit(config.repoRoot, ["update-ref", tempRef, baseSha]);
    if (mkRef.code !== 0) {
      reject(`temp ref create failed: ${mkRef.err || "unknown error"}`);
      return;
    }
    const wt = runGit(config.repoRoot, ["worktree", "add", "-q", scratchWt, tempBranch]);
    if (wt.code !== 0) {
      reject(`scratch worktree create failed: ${wt.err || "unknown error"}`);
      return;
    }
    // Sequential am: gives the exact 1-based failing patch index.
    for (let i = 0; i < qPatches.length; i++) {
      const am = runGit(scratchWt, ["am", qPatches[i]!]);
      if (am.code !== 0) {
        runGit(scratchWt, ["am", "--abort"]);
        const detail = (am.err || am.out).split("\n").filter(Boolean)[0] ?? "unknown error";
        reject(`patch ${i + 1} (${names[i]}) failed to apply: ${detail}`);
        return;
      }
    }
    headSha = runGit(scratchWt, ["rev-parse", "HEAD"]).out;
    appliedTree = runGit(scratchWt, ["rev-parse", "HEAD^{tree}"]).out;

    branch = `incoming/${principal}-${headSha.slice(0, 7)}`;
    const pre = runGit(config.repoRoot, ["rev-parse", "--verify", `refs/heads/${branch}`]);
    const preSha = pre.code === 0 ? pre.out : "";
    if (preSha !== "" && preSha !== headSha) {
      reject(`branch ${branch} already exists with a different head`);
      return;
    }
    if (preSha === "") {
      const upd = runGit(config.repoRoot, ["update-ref", `refs/heads/${branch}`, headSha]);
      if (upd.code !== 0) {
        reject(`register incoming branch failed: ${upd.err || "unknown error"}`);
        return;
      }
      createdFinal = true;
    }
    const rootRev = runGit(config.repoRoot, ["rev-parse", "--verify", `${rootRef}^{commit}`]);
    if (rootRev.code !== 0) {
      rollbackFinal();
      reject(`base ref '${rootRef}' not found in project repo`);
      return;
    }
    const mb = runGit(config.repoRoot, ["merge-base", headSha, rootRev.out]);
    if (mb.code !== 0 || mb.out === "") {
      rollbackFinal();
      reject(`diverged history: no merge-base with ${rootRef}`);
      return;
    }
    baseSha = mb.out;
    const count = runGit(config.repoRoot, ["rev-list", "--count", `${baseSha}..${rootRev.out}`]);
    staleBy = Number.parseInt(count.out || "0", 10) || 0;

    const wtPath = resolve(config.treeDir, branchToPath(branch));
    if (existsSync(wtPath)) {
      rollbackFinal();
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
    runGit(config.repoRoot, ["worktree", "remove", "--force", scratchWt]);
    runGit(config.repoRoot, ["worktree", "prune"]);
    runGit(config.repoRoot, ["update-ref", "-d", tempRef]);
    rmSync(scratch, { recursive: true, force: true });
  }
}
