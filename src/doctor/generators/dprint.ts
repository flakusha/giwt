// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * dprint config generator.
 *
 * Emits `dprint.json`. Plugin URLs match loop-lore pin set.
 */

import { type GeneratedFile, type GeneratorContext, treeDirRel } from "../types.ts";

function dprintConfig(ctx: GeneratorContext) {
  const rel = treeDirRel(ctx.report.root, ctx.options.treeDir);
  return {
    $schema: "https://dprint.dev/schemas/v0.json",
    indentWidth: 2,
    lineWidth: 100,
    excludes: [
      "bun.lock",
      "*.lock",
      ".env",
      "**/node_modules/**",
      "**/dist/**",
      "**/.tmp/**",
      ...(rel === null ? [] : [`**/${rel}/`]),
    ],
    plugins: [
      "https://plugins.dprint.dev/typescript-0.96.1.wasm",
      "https://plugins.dprint.dev/json-0.23.0.wasm",
      "https://plugins.dprint.dev/markdown-0.22.1.wasm",
    ],
  };
}

export function generateDprint(ctx: GeneratorContext): GeneratedFile[] {
  return [
    {
      path: "dprint.json",
      content: JSON.stringify(dprintConfig(ctx), null, 2) + "\n",
    },
  ];
}
