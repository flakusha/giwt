// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

export function appendCoAuthorTrailers(message: string, coAuthors: string[]): string {
  if (coAuthors.length === 0) return message;
  const trailers = coAuthors.map((c) => `Co-authored-by: ${c}`).join("\n");
  const trimmed = message.replace(/\n+$/, "");
  return `${trimmed}\n\n${trailers}\n`;
}

export function parseAuthorString(s: string): { name: string; email: string; } | null {
  const m = s.match(/^(.*)<([^>]+)>$/);
  if (!m) return null;
  return { name: m[1]!.trim(), email: m[2]!.trim() };
}
