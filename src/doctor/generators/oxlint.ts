// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * oxlint config generator.
 *
 * Emits `.oxlintrc.json` (JSON, NOT .ts — matches giwt convention).
 * Categories: correctness=error, suspicious=warn, perf=warn, style=warn.
 * Plugins: typescript, unicorn, import, oxc. env.builtin=true.
 */

import { type GeneratedFile, type GeneratorContext, treeDirRel } from "../types.ts";

function oxlintConfig(ctx: GeneratorContext) {
  const rel = treeDirRel(ctx.report.root, ctx.options.treeDir);
  return {
    $schema: "./node_modules/oxlint/configuration_schema.json",
    plugins: ["typescript", "unicorn", "import", "oxc"],
    categories: {
      correctness: "error",
      suspicious: "warn",
      perf: "warn",
      style: "warn",
    },
    env: {
      builtin: true,
    },
    ignorePatterns: [
      "dist/**",
      "node_modules/**",
      ".tmp/**",
      ...(rel === null ? [] : [`${rel}/**`]),
      "bun.lock",
      "scripts/**",
      "data/**",
      "coverage/**",
      "*.test.ts",
    ],
  };
}

export function generateOxlint(ctx: GeneratorContext): GeneratedFile[] {
  const content = JSON.stringify(oxlintConfig(ctx), null, 2) + "\n";
  return [{ path: ".oxlintrc.json", content }];
}
