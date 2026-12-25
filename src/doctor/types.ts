// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Shared types for `giwt doctor`.
 *
 * Pure data — no FS I/O. Each generator module takes `ProjectReport` +
 * `DoctorOptions` and returns `GeneratedFile[]`.
 */

export type { ProjectReport } from "./detect.ts";
export type { RecommendResult, ToolId, ToolRecommendation, ToolStatus } from "./recommend/types.ts";
import { relative, resolve, sep } from "node:path";
import type { ProjectReport } from "./detect.ts";
import type { ToolId } from "./recommend/types.ts";

export interface DoctorOptions {
  /** Resolved worktree-tree dir; generators exclude it when inside root. */
  treeDir?: string;
  /** Subset of tools to act on. Undefined = act on all recommended. */
  tools?: ToolId[];
  /** When true, do NOT write files; only print the plan. */
  dryRun?: boolean;
  /** Override the project root (defaults to `worktreeRoot`). */
  root?: string;
}

export interface GeneratedFile {
  /** Path relative to project root. Use forward slashes. */
  path: string;
  /** Exact file content. */
  content: string;
  /** Set true to chmod 0755 after write. */
  executable?: boolean;
  /** True when this file replaces a JSON object that should be merged
   *  with the existing one rather than overwriting. */
  merge?: boolean;
}

export interface GeneratorContext {
  report: ProjectReport;
  options: DoctorOptions;
}

/**
 * POSIX relative path of treeDir under root, or null when treeDir is
 * outside root (or root itself). Undefined treeDir keeps legacy `tree`.
 */
export function treeDirRel(root: string, treeDir: string | undefined): string | null {
  if (treeDir === undefined) return "tree";
  const r = resolve(root);
  const t = resolve(treeDir);
  if (t === r || !t.startsWith(r + sep)) return null;
  return relative(r, t).split(sep).join("/");
}
