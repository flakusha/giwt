// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { type DocumentFormat, parseDocument, serializeDocument } from "../document";
import { raw } from "../utils/output";

export function readInput(file: string): string {
  return file === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(file), "utf8");
}

export function output(
  { text, out, summary }: { text: string; out: string | undefined; summary: string; },
): void {
  if (out) {
    mkdirSync(resolve(out, ".."), { recursive: true });
    writeFileSync(resolve(out), text);
    raw(`ok document ${summary} -> ${out}`);
  } else {
    raw(text);
  }
}

export function formatOf(value: string | undefined, role: string): DocumentFormat {
  if (!value) throw new Error(`document: missing ${role} format`);
  const allowed: DocumentFormat[] = ["md", "json", "toml", "yaml", "xml", "html"];
  if (!allowed.includes(value as DocumentFormat)) {
    throw new Error(`document: unknown format '${value}'`);
  }
  return value as DocumentFormat;
}

export function flagValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

export function formatFromExtension(file: string): DocumentFormat {
  const ext = extname(file).toLowerCase();
  const map: Record<string, DocumentFormat> = {
    ".md": "md",
    ".json": "json",
    ".toml": "toml",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".xml": "xml",
    ".html": "html",
    ".htm": "html",
  };
  const format = map[ext];
  if (format === undefined) throw new Error(`document check: no format for '${file}'`);
  return format;
}

interface CanonicalOpts {
  file: string;
  from: DocumentFormat;
  to: string;
}

export function canonical({ file, from, to }: CanonicalOpts): string {
  const text = readInput(file);
  try {
    const doc = parseDocument(text, { format: from, strict: true, source: file });
    return serializeDocument(doc, { format: to as DocumentFormat, pretty: true });
  } catch {
    if (from === to) return text;
    return "";
  }
}

interface UnifiedDiffOpts {
  a: string;
  b: string;
  la: string;
  lb: string;
}

export function unifiedDiff({ a, b, la, lb }: UnifiedDiffOpts): string {
  const al = a.split("\n");
  const bl = b.split("\n");
  const lines: string[] = [`--- ${la}`, `+++ ${lb}`];
  let i = 0;
  while (i < Math.max(al.length, bl.length)) {
    if (al[i] === bl[i]) {
      lines.push(` ${al[i] ?? ""}`);
      i++;
    } else {
      if (i < al.length) lines.push(`-${al[i]}`);
      if (i < bl.length) lines.push(`+${bl[i]}`);
      i++;
    }
  }
  return lines.join("\n");
}

export function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}
