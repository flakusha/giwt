// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Quarantine verification for `giwt placement intake`: bundle prereqs,
 * scratch fetch + fsck, tree path/symlink audit, refname safety, and
 * detached gpg signature checks. Nothing here touches the project repo's
 * refs — scratch lives in a mkdtemp dir and is removed by the caller.
 */

import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { isolatedGitEnv } from "../utils/git";

export interface RunResult {
  code: number;
  out: string;
  err: string;
}

export function runGit(root: string, args: string[]): RunResult {
  const r = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

/** Rejection carrying the stage that failed so provenance can mark it. */
export class IntakeReject extends Error {
  readonly stage: "bundle_verify" | "fsck" | "path_audit" | "refname" | "heads" | "signature";
  constructor(stage: IntakeReject["stage"], reason: string) {
    super(reason);
    this.stage = stage;
  }
}

export interface VerifyOk {
  headRef: string;
  headSha: string;
}

interface VerifyOpts {
  repoRoot: string;
  bundlePath: string;
  scratch: string;
  mark: (stage: "bundle_verify" | "fsck" | "path_audit") => void;
}

function listHeads(repoRoot: string, bundlePath: string): { sha: string; ref: string; }[] {
  const r = runGit(repoRoot, ["bundle", "list-heads", bundlePath]);
  if (r.code !== 0) {
    throw new IntakeReject(
      "bundle_verify",
      `bundle list-heads failed: ${r.err || "unknown error"}`,
    );
  }
  const heads: { sha: string; ref: string; }[] = [];
  for (const line of r.out.split("\n")) {
    const m = line.trim().match(/^([0-9a-f]{40,64})\s+(\S+)$/);
    if (m) heads.push({ sha: m[1]!, ref: m[2]! });
  }
  return heads;
}

export function auditTree(scratch: string, headSha: string): void {
  const r = runGit(scratch, ["ls-tree", "-r", "-z", headSha]);
  if (r.code !== 0) {
    throw new IntakeReject("path_audit", `ls-tree failed: ${r.err || "unknown error"}`);
  }
  const bad: string[] = [];
  for (const entry of r.out.split("\0")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const meta = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").includes("..")) {
      bad.push(path);
      continue;
    }
    if (meta[0] === "120000") {
      const blob = runGit(scratch, ["cat-file", "blob", meta[2]!]);
      const target = blob.out;
      const dir = posix.dirname(path);
      const resolved = posix.normalize(posix.join(dir === "." ? "" : dir, target));
      if (
        target.startsWith("/") || /^[a-zA-Z]:/.test(target) || resolved === ".."
        || resolved.startsWith("../")
      ) {
        bad.push(path);
      }
    }
  }
  if (bad.length > 0) throw new IntakeReject("path_audit", `unsafe tree paths: ${bad.join(", ")}`);
}

export function verifyBundle({ repoRoot, bundlePath, scratch, mark }: VerifyOpts): VerifyOk {
  const bv = runGit(repoRoot, ["bundle", "verify", bundlePath]);
  if (bv.code !== 0) {
    const shas = [...new Set(`${bv.out}\n${bv.err}`.match(/[0-9a-f]{40,64}/g) ?? [])];
    const detail = shas.length > 0
      ? `missing prerequisites: ${shas.join(", ")}`
      : (bv.err || "bundle verify failed");
    throw new IntakeReject("bundle_verify", detail);
  }
  mark("bundle_verify");

  const heads = listHeads(repoRoot, bundlePath);
  const refs = heads.filter((h) => h.ref.startsWith("refs/"));
  const pool = refs.length > 0 ? refs : heads.filter((h) => h.ref === "HEAD");
  if (pool.length === 0) throw new IntakeReject("heads", "bundle has no heads");
  if (pool.length > 1) {
    throw new IntakeReject(
      "heads",
      `bundle has multiple heads (${pool.length}) — intake one ref at a time`,
    );
  }
  const head = pool[0]!;

  if (head.ref.startsWith("refs/")) {
    const fmt = runGit(repoRoot, ["check-ref-format", head.ref]);
    if (fmt.code !== 0) throw new IntakeReject("refname", `unsafe refname: ${head.ref}`);
  }

  try {
    const init = runGit(scratch, ["init", "-q"]);
    if (init.code !== 0) {
      throw new IntakeReject("fsck", `scratch init failed: ${init.err || "unknown error"}`);
    }
    // Seed scratch with project objects as alternates so fsck can walk the
    // bundle's prerequisite parents without unbundling into the project repo.
    mkdirSync(join(scratch, ".git", "objects", "info"), { recursive: true });
    const common = runGit(repoRoot, ["rev-parse", "--git-common-dir"]);
    const objects = join(resolve(repoRoot, common.out || ".git"), "objects");
    writeFileSync(join(scratch, ".git", "objects", "info", "alternates"), `${objects}\n`);
    const fetch = runGit(scratch, [
      "fetch",
      "-q",
      bundlePath,
      `${head.ref}:refs/heads/intake-head`,
    ]);
    if (fetch.code !== 0) {
      throw new IntakeReject("fsck", `scratch fetch failed: ${fetch.err || "unknown error"}`);
    }
    const fsck = runGit(scratch, ["fsck", "--strict", head.sha]);
    if (fsck.code !== 0) {
      const first = (fsck.err || fsck.out).split("\n").filter(Boolean).slice(0, 3).join("; ");
      throw new IntakeReject("fsck", `fsck failed: ${first || "unknown error"}`);
    }
    mark("fsck");
  } catch (e) {
    if (e instanceof IntakeReject) throw e;
    throw new IntakeReject("fsck", `scratch verify failed: ${(e as Error).message}`);
  }

  auditTree(scratch, head.sha);
  mark("path_audit");
  return { headRef: head.ref, headSha: head.sha };
}

export type SignatureStatus = "verified" | "absent" | "failed";

export interface SignatureResult {
  status: SignatureStatus;
  signer?: string;
  keyId?: string;
}

/** Detached gpg verify; caller's env (GNUPGHOME) passes through via isolatedGitEnv. */
export function verifySignature(sigPath: string, bundlePath: string): SignatureResult {
  const r = Bun.spawnSync(["gpg", "--verify", sigPath, bundlePath], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  const text = `${r.stdout.toString()}\n${r.stderr.toString()}`;
  if (r.exitCode !== 0) return { status: "failed" };
  const signer = text.match(/Good signature from "([^"]+)"/)?.[1];
  const keyId = text.match(/using \w+ key ([0-9A-Fa-f]+)/)?.[1]
    ?? text.match(/key ([0-9A-Fa-f]{8,})/)?.[1];
  return {
    status: "verified",
    ...(signer !== undefined && { signer }),
    ...(keyId !== undefined && { keyId }),
  };
}

export function removeScratch(scratch: string): void {
  rmSync(scratch, { recursive: true, force: true });
}
export interface Parsed {
  bundle?: string;
  remote?: string;
  ref?: string;
  principal?: string;
  machine?: string;
  signature?: string;
  requireSignature: boolean;
  /** Patch-series vector: directory of .patch files (mutually exclusive with bundle). */
  series?: string;
  base?: string;
}

export function parseArgs(args: string[]): Parsed | null {
  const positional: string[] = [];
  let remote: string | undefined;
  let series: string | undefined;
  let base: string | undefined;
  let principal: string | undefined;
  let machine: string | undefined;
  let signature: string | undefined;
  let requireSignature = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (flag: string): string | undefined => {
      if (arg === flag) return args[++i];
      return arg.startsWith(`${flag}=`) ? arg.slice(flag.length + 1) : undefined;
    };
    let v: string | undefined;
    if ((v = value("--principal")) !== undefined) principal = v;
    else if ((v = value("--machine")) !== undefined) machine = v;
    else if ((v = value("--signature")) !== undefined) signature = v;
    else if ((v = value("--remote")) !== undefined) remote = v;
    else if ((v = value("--series")) !== undefined) series = v;
    else if ((v = value("--base")) !== undefined) base = v;
    else if (arg === "--require-signature") requireSignature = true;
    else if (arg.startsWith("-")) return null;
    else positional.push(arg);
  }
  const bad = principal === "" || machine === "" || signature === "" || remote === ""
    || series === "" || base === "";
  if (bad) return null;
  if (remote !== undefined) {
    if (
      positional.length !== 1 || positional[0] === "" || series !== undefined || base !== undefined
      || signature !== undefined || requireSignature
    ) return null;
    return {
      remote,
      ref: positional[0]!,
      requireSignature,
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  }
  if (series !== undefined) {
    if (positional.length !== 0 || signature !== undefined || requireSignature) return null;
    return {
      requireSignature,
      series,
      ...(base !== undefined && { base }),
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  }
  if (positional.length !== 1 || positional[0] === "" || base !== undefined) return null;
  return {
    bundle: positional[0]!,
    requireSignature,
    ...(principal !== undefined && { principal }),
    ...(machine !== undefined && { machine }),
    ...(signature !== undefined && { signature }),
  };
}

export function sanitizePrincipal(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned === "" ? "unknown" : cleaned;
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  const reader = Bun.file(path).stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) hash.update(Buffer.from(value));
  }
  return hash.digest("hex");
}
