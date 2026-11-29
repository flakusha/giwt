// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt document` — CLI for strict document parse/serialize/convert. */

import { readFileSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import {
  type ConversionProfile,
  convertDocument,
  DOCUMENT_FORMATS,
  type DocumentFormat,
  type DocumentObject,
  parseDocument,
  serializeDocument,
} from "../document";
import { raw } from "../utils/output";

const USAGE = [
  "Usage: giwt document <formats|parse|serialize|convert|check> [args...]",
  "  formats                            list supported formats and conversion profiles",
  "  parse <format> <file|-> [--lenient] [--source <name>]",
  "                                     JSON DocumentObject on stdout (strict by default)",
  "  serialize <format> <file.json> [--out <path>]",
  "                                     render a DocumentObject (or bare data JSON) to text",
  "  convert <from> <to> <profile> <file|-> [--out <path>] [--lenient]",
  "                                     profiles: ticket (md↔json), data (json/toml/yaml), tree (xml/html/json)",
  "  check <file ...>                   parse→serialize→parse fixed-point check (format by extension)",
];

function readInput(file: string): string {
  return file === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(file), "utf8");
}

function output({
  text,
  out,
  summary,
}: {
  text: string;
  out: string | undefined;
  summary: string;
}): void {
  if (out !== undefined) {
    writeFileSync(resolve(out), text);
    raw(`ok document ${summary} → ${out}`);
  } else {
    raw(text.replace(/\n$/, ""));
  }
}

function formatOf(value: string | undefined, role: string): DocumentFormat {
  if (value === undefined || !DOCUMENT_FORMATS.includes(value as DocumentFormat)) {
    throw new Error(`document: unknown ${role} format '${value ?? ""}'`);
  }
  return value as DocumentFormat;
}

function flagValue(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

function formatFromExtension(file: string): DocumentFormat {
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
    const file = rest[3];
    if (!file) throw new Error("document convert: expected <file|->");
    output({
      text: convertDocument(readInput(file), { from, to, profile, strict }),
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

  for (const line of USAGE) raw(line);
  throw new Error(`document: unknown mode '${mode}'`);
}
