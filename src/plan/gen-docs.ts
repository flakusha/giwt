// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Generate epics-index.md — consolidated epic index from .plan/epics/.
 *
 * Reads all epic-*.md files, extracts status/priority/title from
 * frontmatter-like headers, and generates a markdown index with per-epic
 * sections and a summary table.
 *
 * Pure logic — no process.exit / console.log. Caller handles reporting.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generatedHeader } from "../utils/reuse-toml";

export interface Epic {
  file: string;
  title: string;
  status: string;
  priority: string;
  effort: string;
  type: string;
  tags: string[];
  overview: string;
  taskDone: number;
  taskTotal: number;
}

/** Parse an epic markdown file into structured data. */
export function parseEpic(filePath: string): Epic | null {
  const raw = readFileSync(filePath, "utf8");
  const filename = filePath.split("/").pop() ?? "";

  // Extract title from heading
  const titleMatch = raw.match(/^#\s+(?:EPIC:\s*)?(.+)$/m);
  const title = titleMatch?.[1]?.trim() ?? filename.replace(/\.md$/, "");

  // Extract metadata fields
  const statusMatch = raw.match(/\*\*Status:\*\*\s*(.+)/);
  const priorityMatch = raw.match(/\*\*Priority:\*\*\s*(.+)/);
  const effortMatch = raw.match(/\*\*Effort:\*\*\s*(.+)/);
  const typeMatch = raw.match(/\*\*Type:\*\*\s*(.+)/);
  const tagsMatch = raw.match(/\*\*Tags:\*\*\s*(.+)/);

  // Extract overview (first paragraph after ## Overview)
  const overviewMatch = raw.match(/## Overview\s*\n\s*\n([\s\S]*?)(?=\n##)/);
  const overview = overviewMatch?.[1]?.trim().split("\n")[0] ?? "";

  // Tasks are scoped to their sections: Linked Tasks checkboxes plus Related
  // tickets entries. A checkbox-style related entry counts once (via
  // relatedChecked/relatedItems, never via the linked tally), and checkbox
  // prose elsewhere (e.g. acceptance criteria) never bleeds into the count.
  const linkedMatch = raw.match(/## Linked Tasks\s*\n([\s\S]*?)(?=\n## |\s*$)/);
  const linkedSection = linkedMatch?.[1] ?? "";
  const linkedBoxes = linkedSection.match(/- \[[ x]\]/g) ?? [];
  const linkedChecked = linkedSection.match(/- \[x\]/g) ?? [];

  const relatedMatch = raw.match(/## Related tickets\s*\n([\s\S]*?)(?=\n## |\s*$)/);
  const relatedSection = relatedMatch?.[1] ?? "";
  const relatedItems = relatedSection.match(/^[-*]\s+(?!\[)[^\n]+/gm) ?? [];
  const relatedBoxes = relatedSection.match(/- \[[ x]\]/g) ?? [];
  const relatedChecked = relatedSection.match(/^- \[x\]\s+.+$/gm) ?? [];

  return {
    file: filename,
    title,
    status: statusMatch?.[1]?.trim() ?? "Unknown",
    priority: priorityMatch?.[1]?.trim() ?? "Unknown",
    effort: effortMatch?.[1]?.trim() ?? "Unknown",
    type: typeMatch?.[1]?.trim() ?? "Unknown",
    tags: tagsMatch?.[1]?.split(",").map((t) => t.trim()).filter(Boolean) ?? [],
    overview,
    taskDone: linkedChecked.length + relatedChecked.length,
    taskTotal: linkedBoxes.length + relatedItems.length + relatedBoxes.length,
  };
}

/** Collect all epic-*.md files from the epics directory. */
export function collectEpics(epicsDir: string): Epic[] {
  if (!existsSync(epicsDir)) return [];

  const files = readdirSync(epicsDir).filter((f) => f.startsWith("epic-") && f.endsWith(".md"));
  const epics: Epic[] = [];
  for (const file of files) {
    const epic = parseEpic(join(epicsDir, file));
    if (epic) epics.push(epic);
  }

  // Sort by status priority, then title
  const statusOrder: Record<string, number> = {
    "🔄 In Progress": 0,
    "📋 Planned": 1,
    "📝 Draft": 2,
    "✅ Complete": 3,
  };
  epics.sort((a, b) => {
    const sa = statusOrder[a.status] ?? 99;
    const sb = statusOrder[b.status] ?? 99;
    if (sa !== sb) return sa - sb;
    return a.title.localeCompare(b.title);
  });

  return epics;
}

/**
 * Generate epics-index.md content from parsed epics.
 * Returns the markdown string; does not write to disk.
 */
// oxlint-disable-next-line giwt-style/options-object-params -- public API compatibility
export function generateIndex(
  epics: Epic[],
  backlogPath: string,
  opts: { header?: string; } = {},
): string {
  // No header by default: the generator does not know the consuming repo's
  // license, so asserting one is the defect
  // (BUG-generated-plan-files-stamped-with-giwt-s-own-agpl-header-in-).
  let md = opts.header ? `${opts.header.replace(/\n$/, "")}\n\n` : "";
  md += "# Epics Index\n\n";
  md += "> Auto-generated from `.plan/epics/`. Do not edit manually.\n";
  md += `> Regenerate with \`giwt plan gen-docs\`.\n\n`;
  md += `**Total:** ${epics.length} epics\n\n`;

  // Summary table
  md += "## Summary\n\n";
  md += "| Status | Title | Priority | Effort | Tasks | File |\n";
  md += "| ------ | ----- | -------- | ------ | ----- | ---- |\n";
  for (const e of epics) {
    md += `| ${e.status} | ${e.title} | ${e.priority} | ${e.effort} | ${
      e.taskTotal === 0 ? 0 : `${e.taskDone}/${e.taskTotal}`
    } | [${e.file}](/.plan/epics/${e.file}) |\n`;
  }

  md += "\n---\n\n";

  // Per-epic sections
  md += "## Epics\n";
  for (const e of epics) {
    md += `\n### ${e.title}\n\n`;
    md += `- **Status:** ${e.status}\n`;
    md += `- **Priority:** ${e.priority}\n`;
    md += `- **Effort:** ${e.effort}\n`;
    md += `- **Type:** ${e.type}\n`;
    if (e.tags.length > 0) {
      md += `- **Tags:** ${e.tags.join(", ")}\n`;
    }
    md += `- **File:** \`.plan/epics/${e.file}\`\n`;
    if (e.overview) {
      md += `\n${e.overview}\n`;
    }
  }

  // Backlog reference
  if (existsSync(backlogPath)) {
    md += "---\n\n";
    md += "## Backlog\n\n";
    md += "Full backlog with prioritized tasks: [.plan/backlog/](/.plan/backlog/)\n\n";
  }

  return md;
}

/** Full generation: collect epics, generate index, write to disk. */
export interface GenDocsOpts {
  epicsDir: string;
  outPath: string;
  backlogPath: string;
  /** Overrides the destination-derived SPDX header when given. */
  header?: string;
}

export function genDocs(
  { epicsDir, outPath, backlogPath, header }: GenDocsOpts,
): {
  epics: Epic[];
  output: string;
} {
  const epics = collectEpics(epicsDir);
  // Header follows the destination path (nearest REUSE.toml), derived here so
  // no write path can forget it.
  const output = generateIndex(epics, backlogPath, {
    header: header ?? generatedHeader(outPath, ".md"),
  });
  writeFileSync(outPath, output);
  return { epics, output };
}
