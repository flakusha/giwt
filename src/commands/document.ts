// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
// size-allow: 300

/** `giwt document` — CLI for strict document parse/serialize/convert. */

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type ConversionProfile,
  convertDocument,
  DOCUMENT_FORMATS,
  type DocumentObject,
  parseDocument,
  serializeDocument,
} from "../document";
import { raw } from "../utils/output";
import {
  canonical,
  flagValue,
  formatFromExtension,
  formatOf,
  output,
  readInput,
  unifiedDiff,
  walkFiles,
} from "./document-helpers";

const USAGE = [
  "Usage: giwt document <formats|parse|serialize|convert|check|diff|search> [args...]",
  "  formats                            list supported formats and conversion profiles",
  "  parse <format> <file|-> [--lenient] [--source <name>]",
  "                                     JSON DocumentObject on stdout (strict by default)",
  "  serialize <format> <file.json> [--out <path>]",
  "                                     render a DocumentObject (or bare data JSON) to text",
  "  convert <from> <to> <profile> <file|dir|-> [--out <path>] [--lenient]",
  "                                     profiles: ticket (md↔json), data (json/toml/yaml), tree (xml/html/json)",
  "  check <file ...>                   parse→serialize→parse fixed-point check (format by extension)",
  "  diff <a> <b> [--format <fmt>] [--json]  normalize both to canonical form (default md) then diff",
  "  search <query> <file|dir>        convert corpus to markdown and run ranked full-text search",
];

export async function runDocument(args: string[]): Promise<void> {
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    for (const line of USAGE) raw(line);
    return;
  }
  const [mode, ...rest] = args;
  const strict = !rest.includes("--lenient");
  const out = flagValue(rest, "--out");

  if (mode === "formats") {
    raw(`formats: ${DOCUMENT_FORMATS.join(", ")}`);
    raw("profiles: ticket (md↔json), data (json/toml/yaml), tree (xml/html/json)");
    return;
  }

  if (mode === "parse") {
    const format = formatOf(rest[0], "source");
    const file = rest[1];
    if (!file) throw new Error("document parse: expected <file|->");
    const doc = parseDocument(readInput(file), {
      format,
      strict,
      ...(rest.includes("--source") ? { source: flagValue(rest, "--source") ?? file } : {}),
    });
    raw(JSON.stringify(
      {
        format: doc.format,
        data: doc.data,
        ...(doc.source ? { source: { name: doc.source.name } } : {}),
      },
      null,
      2,
    ));
    return;
  }

  if (mode === "serialize") {
    const format = formatOf(rest[0], "target");
    const file = rest[1];
    if (!file) throw new Error("document serialize: expected <file.json>");
    const parsed: unknown = JSON.parse(readInput(file));
    const envelope = typeof parsed === "object" && parsed !== null && "data" in parsed
      ? parsed as DocumentObject
      : { format, data: parsed, source: undefined };
    output({ text: serializeDocument(envelope, { pretty: true }), out, summary: "serialize" });
    return;
  }

  if (mode === "convert") {
    const from = formatOf(rest[0], "from");
    const to = formatOf(rest[1], "to");
    const profile = rest[2] as ConversionProfile | undefined;
    if (profile !== "ticket" && profile !== "data" && profile !== "tree") {
      throw new Error(`document convert: unknown profile '${profile ?? ""}'`);
    }
    const target = rest[3];
    if (!target) throw new Error("document convert: expected <file|dir|->");
    if (target !== "-" && statSync(target).isDirectory()) {
      const outDir = out ?? target + "-converted";
      const files = walkFiles(target).filter((f) => formatFromExtension(f) === from);
      let count = 0;
      for (const file of files) {
        const rel = file.slice(resolve(target).length + 1);
        const dest = resolve(outDir, rel).replace(new RegExp("\\." + from + "$"), "." + to);
        mkdirSync(resolve(dest, ".."), { recursive: true });
        const text = convertDocument(readInput(file), { from, to, profile, strict });
        writeFileSync(dest, text);
        count++;
      }
      raw(`ok document convert ${count} file(s) -> ${outDir}`);
      return;
    }
    output({
      text: convertDocument(readInput(target), { from, to, profile, strict }),
      out,
      summary: "convert",
    });
    return;
  }

  if (mode === "check") {
    const files = rest.filter((arg) => !arg.startsWith("--"));
    if (files.length === 0) throw new Error("document check: expected at least one file");
    const failures: string[] = [];
    for (const file of files) {
      const format = formatFromExtension(file);
      const text = readInput(file);
      const doc = parseDocument(text, { format, source: file });
      const once = serializeDocument(doc);
      const reparsed = parseDocument(once, { format, source: file });
      if (
        serializeDocument(reparsed) !== once
        || (format !== "html" && JSON.stringify(reparsed.data) !== JSON.stringify(doc.data))
        || (format === "md" && once !== text)
      ) {
        failures.push(file);
      }
    }
    if (failures.length > 0) throw new Error(`document check failed: ${failures.join(", ")}`);
    raw(`ok document check ${files.length} file(s) round-trip clean`);
    return;
  }

  if (mode === "search") {
    const query = rest[0];
    const target = rest[1];
    if (!query || !target) throw new Error("document search: expected <query> <file|dir>");
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const files = statSync(target).isDirectory() ? walkFiles(target) : [target];
    const results: { file: string; score: number; }[] = [];
    for (const file of files) {
      let text = "";
      try {
        text = canonical({ file, from: formatFromExtension(file), to: "md" }).toLowerCase();
      } catch {
        continue;
      }
      let score = 0;
      for (const token of tokens) {
        let idx = -1;
        while ((idx = text.indexOf(token, idx + 1)) !== -1) score++;
      }
      if (score > 0) results.push({ file, score });
    }
    results.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    if (results.length === 0) raw("no matches");
    else for (const r of results) raw(`${r.score}\t${r.file}`);
    return;
  }

  if (mode === "search") {
    const query = rest[0];
    const target = rest[1];
    if (!query || !target) throw new Error("document search: expected <query> <file|dir>");
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const files = statSync(target).isDirectory() ? walkFiles(target) : [target];
    const results: { file: string; score: number; }[] = [];
    for (const file of files) {
      let text = "";
      try {
        text = canonical({ file, from: formatFromExtension(file), to: "md" }).toLowerCase();
      } catch {
        continue;
      }
      let score = 0;
      for (const token of tokens) {
        let idx = -1;
        while ((idx = text.indexOf(token, idx + 1)) !== -1) score++;
      }
      if (score > 0) results.push({ file, score });
    }
    results.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    if (results.length === 0) raw("no matches");
    else for (const r of results) raw(`${r.score}\t${r.file}`);
    return;
  }

  if (mode === "search") {
    const query = rest[0];
    const target = rest[1];
    if (!query || !target) throw new Error("document search: expected <query> <file|dir>");
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const files = statSync(target).isDirectory() ? walkFiles(target) : [target];
    const results: { file: string; score: number; }[] = [];
    for (const file of files) {
      let text = "";
      try {
        text = canonical({ file, from: formatFromExtension(file), to: "md" }).toLowerCase();
      } catch {
        continue;
      }
      let score = 0;
      for (const token of tokens) {
        let idx = -1;
        while ((idx = text.indexOf(token, idx + 1)) !== -1) score++;
      }
      if (score > 0) results.push({ file, score });
    }
    results.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    if (results.length === 0) raw("no matches");
    else for (const r of results) raw(`${r.score}\t${r.file}`);
    return;
  }

  if (mode === "search") {
    const query = rest[0];
    const target = rest[1];
    if (!query || !target) throw new Error("document search: expected <query> <file|dir>");
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const files = statSync(target).isDirectory() ? walkFiles(target) : [target];
    const results: { file: string; score: number; }[] = [];
    for (const file of files) {
      let text = "";
      try {
        text = canonical({ file, from: formatFromExtension(file), to: "md" }).toLowerCase();
      } catch {
        continue;
      }
      let score = 0;
      for (const token of tokens) {
        let idx = -1;
        while ((idx = text.indexOf(token, idx + 1)) !== -1) score++;
      }
      if (score > 0) results.push({ file, score });
    }
    results.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    if (results.length === 0) raw("no matches");
    else for (const r of results) raw(`${r.score}\t${r.file}`);
    return;
  }

  if (mode === "diff") {
    const a = rest[0];
    const b = rest[1];
    if (!a || !b) throw new Error("document diff: expected <a> <b>");
    const format = flagValue(rest, "--format") ?? "md";
    const json = rest.includes("--json");
    const fa = formatFromExtension(a);
    const fb = formatFromExtension(b);
    const ca = canonical({ file: a, from: fa, to: format });
    const cb = canonical({ file: b, from: fb, to: format });
    const identical = ca === cb;
    const diffText = unifiedDiff({ a: ca, b: cb, la: a, lb: b });
    if (json) {
      raw(JSON.stringify({ a, b, format, identical, diff: diffText }, null, 2));
    } else {
      if (identical) raw("no differences");
      else raw(diffText);
    }
    return;
  }

  for (const line of USAGE) raw(line);
  throw new Error(`document: unknown mode '${mode}'`);
}
