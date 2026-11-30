// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { readFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  convertDocument,
  type DocumentFormat,
  parseDocument,
  serializeDocument,
} from "../document";

export function readInput(file: string): string {
  return file === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(file), "utf8");
}

export function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export function canonical(file: string, from: DocumentFormat, to: string): string {
  const text = readInput(file);
  if (from === to) {
    try {
      return serializeDocument(parseDocument(text, { format: from, source: file }), {
        pretty: true,
      });
    } catch {
      return text;
    }
  }
  if (to === "md" && from === "json") {
    try {
      return convertDocument(text, {
        from: "json",
        to: "md",
        profile: "ticket",
        strict: false,
        source: file,
      });
    } catch { /* fall through */ }
  }
  try {
    return convertDocument(text, {
      from,
      to: to as DocumentFormat,
      profile: "data",
      strict: false,
      source: file,
    });
  } catch { /* fall through */ }
  try {
    return convertDocument(text, {
      from,
      to: to as DocumentFormat,
      profile: "tree",
      strict: false,
      source: file,
    });
  } catch { /* fall through */ }
  try {
    return serializeDocument(parseDocument(text, { format: from, source: file }), { pretty: true });
  } catch {
    return text;
  }
}

export function unifiedDiff(a: string, b: string, la: string, lb: string): string {
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const lines: string[] = [`--- ${la}`, `+++ ${lb}`];
  const n = aLines.length, m = bLines.length;
  let i = 0;
  while (i < n && i < m && aLines[i] === bLines[i]) i++;
  let j = n - 1, k = m - 1;
  while (j >= i && k >= i && aLines[j] === bLines[k]) {
    j--;
    k--;
  }
  for (let p = 0; p < i; p++) lines.push(` ${aLines[p]}`);
  for (let p = i; p <= j; p++) lines.push(`-${aLines[p]}`);
  for (let p = i; p <= k; p++) lines.push(`+${bLines[p]}`);
  for (let p = j + 1; p < n; p++) lines.push(` ${aLines[p]}`);
  return lines.join("\n");
}
