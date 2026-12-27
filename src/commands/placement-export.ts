// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt placement export <branch-or-path> --out <dir> --include <glob>...`
 * — producer side of the asset-pack format (PLAN §3.2/§3.3): writes
 * `<out>/manifest.json` + content-addressed `<out>/blobs/<sha256>`.
 *
 * Producer discipline (decided: whole-export reject, never silent drop —
 * a producer must not quietly ship a pack missing a file the caller
 * asked for, and must never ship a secret/symlink by accident):
 * denylist basenames, symlink entries, `.git/` paths, and absolute/`..`
 * include patterns reject the entire export (exit 1, naming offender).
 * Directories matched by a glob are skipped silently.
 *
 * Dedupe: identical content (same sha256) collapses to ONE blob file and
 * ONE asset entry (content-addressed pack); the first source path in
 * sorted order wins deterministically.
 *
 * Nullable producer-unknown manifest fields (job_id, source_asset_ids,
 * source_asset_id, caption, alt_text, workflow, ivss) are OMITTED
 * entirely rather than emitted null — conditional-spread principle.
 *
 * `pack_sha256` rule: sha256 over the exact manifest.json bytes
 * serialized with the `pack_sha256` field set to "" (zeroed); the file
 * is then rewritten with the real value. No trailing newline, so the
 * rule is reproducible by parse → zero → JSON.stringify(m, null, 2).
 */

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { findWorktree, type WorktreeConfig } from "../utils/config";
import { getWorktrees } from "../utils/git";
import { log, outcomeLine, raw } from "../utils/output";
import { runGit, sha256File } from "./placement-intake-verify";
import { isInside } from "./placement-state";

import {
  classifyAsset,
  EXPORT_USAGE,
  isSecretBasename,
  packIdOf,
  packShaOf,
  parseArgs,
} from "./placement-export-lib";
export { classifyAsset, isSecretBasename } from "./placement-export-lib";

function fail(message: string): void {
  log("error", message);
  process.exitCode = 1;
}

function failUsage(message: string): void {
  log("error", `${message}\n${EXPORT_USAGE}`);
  process.exitCode = 1;
}

/** Repo-tree/sibling/absolute placement of the worktree (intake's inline logic, localized). */
function placementRootOf(config: WorktreeConfig, wtPath: string): string {
  const anchor = isInside(wtPath, config.treeDir) ? config.treeDir : wtPath;
  const rel = relative(config.repoRoot, anchor);
  if (!rel.startsWith("..")) return "repo-tree";
  return dirname(resolve(anchor)) === dirname(resolve(config.repoRoot)) ? "sibling" : "absolute";
}

interface Asset {
  srcRel: string;
  sha256: string;
  sizeBytes: number;
  kind: string;
  mimeType: string;
}

export async function runExport(args: string[], config: WorktreeConfig): Promise<void> {
  const parsed = parseArgs(args);
  if (parsed === null) return failUsage("placement export: invalid arguments");
  const worktrees = await getWorktrees(config.repoRoot);
  const byPath = new Map(worktrees.map((w) => [resolve(w.path), w]));
  const targetPath = resolve(parsed.target);
  let wtPath: string | null = null;
  let branch = "";
  const pathEntry = byPath.get(targetPath);
  if (
    pathEntry
    && existsSync(join(targetPath, ".git"))
    && runGit(targetPath, ["rev-parse", "--verify", "HEAD"]).code === 0
  ) {
    wtPath = targetPath;
    branch = pathEntry.branch.replace(/^refs\/heads\//, "");
  } else {
    const found = findWorktree(parsed.target, config);
    const entry = worktrees.find((w) => w.branch.replace(/^refs\/heads\//, "") === parsed.target);
    wtPath = found ?? (entry ? resolve(entry.path) : null);
    branch = parsed.target;
  }
  if (!wtPath) return fail(`placement export: unknown branch or worktree path '${parsed.target}'`);
  if (!branch) {
    const b = runGit(wtPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
    branch = b.code === 0 && b.out && b.out !== "HEAD" ? b.out : "";
  }

  for (const pattern of parsed.includes) {
    const bad = pattern.startsWith("/") || /^[a-zA-Z]:/.test(pattern)
      || pattern.split("/").includes("..");
    if (bad) return fail(`placement export: include pattern escapes worktree: ${pattern}`);
  }

  const selected = new Set<string>();
  for (const pattern of parsed.includes) {
    for await (const hit of new Bun.Glob(pattern).scan({ cwd: wtPath, onlyFiles: false })) {
      selected.add(hit);
    }
  }
  const srcRels = [...selected].sort();
  const files: string[] = [];
  for (const rel of srcRels) {
    if (rel.startsWith("../") || rel === ".." || rel.startsWith("/")) {
      return fail(`placement export: selected path escapes worktree: ${rel}`);
    }
    if (rel === ".git" || rel.startsWith(".git/")) {
      return fail(`placement export: refusing to export .git path: ${rel}`);
    }
    const st = lstatSync(join(wtPath, rel));
    if (st.isSymbolicLink()) return fail(`placement export: refusing symlink: ${rel}`);
    if (st.isDirectory()) continue;
    if (!st.isFile()) continue;
    if (isSecretBasename(basename(rel))) {
      return fail(`placement export: refusing secret-denylisted file: ${rel}`);
    }
    files.push(rel);
  }
  if (files.length === 0) return fail("placement export: empty selection (no files matched)");

  const outDir = resolve(parsed.out);
  if (isInside(outDir, wtPath)) {
    return fail(`placement export: --out is inside the source worktree: ${outDir}`);
  }
  if (existsSync(join(outDir, "manifest.json"))) {
    return fail(
      `placement export: refusing to clobber existing manifest: ${join(outDir, "manifest.json")}`,
    );
  }

  const head = runGit(wtPath, ["rev-parse", "HEAD"]);
  if (head.code !== 0 || !head.out) {
    return fail(`placement export: cannot resolve HEAD in ${wtPath}`);
  }

  const bySha = new Map<string, Asset>();
  for (const rel of files) {
    const abs = join(wtPath, rel);
    const sha = await sha256File(abs);
    if (bySha.has(sha)) continue;
    const { kind, mimeType } = classifyAsset(rel);
    bySha.set(sha, { srcRel: rel, sha256: sha, sizeBytes: statSync(abs).size, kind, mimeType });
  }
  const assets = [...bySha.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
  const packId = packIdOf(assets.map((a) => a.sha256));
  const email = runGit(wtPath, ["config", "user.email"]);
  const principal = parsed.principal ?? (email.code === 0 && email.out ? email.out : "unknown");
  const wtRel = relative(config.repoRoot, wtPath);
  const manifest = {
    manifest_version: 1,
    pack_id: packId,
    created_at: new Date().toISOString(),
    producer: { tool: "giwt placement export", tool_version: pkg.version, principal },
    lineage: {
      project: basename(config.repoRoot),
      repo_root_name: basename(config.repoRoot),
      worktree: wtRel === "" ? "." : wtRel.split(sep).join("/"),
      branch,
      head_sha: head.out,
      placement_root: placementRootOf(config, wtPath),
    },
    assets: assets.map((a) => ({
      path_in_pack: `blobs/${a.sha256}`,
      sha256: a.sha256,
      size_bytes: a.sizeBytes,
      mime_type: a.mimeType,
      kind: a.kind,
      license: parsed.license ?? "unknown",
      rights: { consent: parsed.consent ?? "unknown", contains_personal_data: parsed.personalData },
    })),
    pack_sha256: "",
  };

  mkdirSync(join(outDir, "blobs"), { recursive: true });
  for (const a of assets) copyFileSync(join(wtPath, a.srcRel), join(outDir, "blobs", a.sha256));
  const zeroed = JSON.stringify(manifest, null, 2);
  manifest.pack_sha256 = packShaOf(zeroed);
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

  // Self-verify: re-hash every blob + recompute pack_sha256 from written bytes.
  let verifyError: string | null = null;
  for (const a of assets) {
    if ((await sha256File(join(outDir, "blobs", a.sha256))) !== a.sha256) {
      verifyError = `blob hash mismatch: ${a.sha256}`;
    }
  }
  if (!verifyError) {
    const written = JSON.parse(
      readFileSync(join(outDir, "manifest.json"), "utf8"),
    ) as typeof manifest;
    const recomputed = packShaOf(JSON.stringify({ ...written, pack_sha256: "" }, null, 2));
    // Key order after parse follows file order, so the zeroed re-serialization matches.
    if (recomputed !== written.pack_sha256) verifyError = "pack_sha256 recompute mismatch";
    else if (packIdOf(written.assets.map((x) => x.sha256).sort()) !== written.pack_id) {
      verifyError = "pack_id recompute mismatch";
    }
  }
  if (verifyError) return fail(`placement export: self-verify failed: ${verifyError}`);

  let total = 0;
  for (const a of assets) {
    raw(`blob ${a.sha256.slice(0, 12)} ${a.kind} ${a.srcRel}`);
    total += a.sizeBytes;
  }
  const summary = `pack ${packId} assets ${assets.length} bytes ${total} -> ${outDir}`;
  raw(summary);
  outcomeLine(true, `placement export ${summary}`);
}
