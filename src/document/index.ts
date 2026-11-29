// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt/document` — strict document parsing, serialization and conversion.
 *
 * Strict by default: malformed input throws DocumentParseError (format,
 * source name, line/column) instead of warning and defaulting. Cross-format
 * conversion requires an explicit profile; there is no implicit lossy
 * Markdown↔YAML↔HTML guessing. Install as a package subpath so consumers do
 * not pull in the CLI module graph:
 *
 *   import { parseDocument, convertDocument } from "giwt/document";
 */

import { parseHtml, serializeHtml } from "./html";
import { parseJson, serializeJson } from "./json";
import { parseMarkdown, serializeMarkdown } from "./markdown";
import { parseToml, serializeToml } from "./toml";
import {
  DOCUMENT_FORMATS,
  DocumentConversionError,
  type DocumentConvertOptions,
  type DocumentFormat,
  type DocumentLimits,
  type DocumentObject,
  type DocumentParseOptions,
  type DocumentSerializeOptions,
} from "./types";
import { parseXml, serializeXml } from "./xml";
import { parseYaml, serializeYaml } from "./yaml";

export {
  DEFAULT_DOCUMENT_LIMITS,
  DOCUMENT_FORMATS,
  DocumentConversionError,
  DocumentParseError,
} from "./types";
export type {
  ConversionProfile,
  DocumentConvertOptions,
  DocumentFormat,
  DocumentLimits,
  DocumentObject,
  DocumentParseOptions,
  DocumentSerializeOptions,
  DocumentSource,
} from "./types";

interface ParseArgs {
  text: string;
  strict: boolean;
  source: string;
  limits: Partial<DocumentLimits> | undefined;
}

const PARSERS: Record<DocumentFormat, (args: ParseArgs) => unknown> = {
  md: (args) => parseMarkdown({ ...args, format: "md" }),
  json: parseJson,
  toml: parseToml,
  yaml: parseYaml,
  xml: parseXml,
  html: parseHtml,
};

const SERIALIZERS: Record<DocumentFormat, (data: unknown, pretty: boolean) => string> = {
  md: (data) => serializeMarkdown(data),
  json: serializeJson,
  toml: (data) => serializeToml(data),
  yaml: (data) => serializeYaml(data),
  xml: (data) => serializeXml(data),
  html: (data) => serializeHtml(data),
};

const DATA_FORMATS: readonly DocumentFormat[] = ["json", "toml", "yaml"];
const TREE_FORMATS: readonly DocumentFormat[] = ["xml", "html", "json"];

function assertFormat(format: DocumentFormat, role: string): void {
  if (!DOCUMENT_FORMATS.includes(format)) {
    throw new Error(`unknown ${role} format '${format}' (expected ${DOCUMENT_FORMATS.join(", ")})`);
  }
}

function sourceOf(input: string, source: DocumentParseOptions["source"]) {
  return typeof source === "string" ? { name: source, text: input } : source;
}

/** Parse text into a format-tagged object. Throws on malformed input. */
export function parseDocument(input: string, options: DocumentParseOptions): DocumentObject {
  assertFormat(options.format, "parse");
  const source = sourceOf(input, options.source);
  const data = PARSERS[options.format]({
    text: input,
    strict: options.strict !== false,
    source: source?.name ?? "<input>",
    limits: options.limits,
  });
  return { format: options.format, data, source };
}

/** Serialize a document back to its own format (format-preserving). */
export function serializeDocument(
  document: DocumentObject,
  options: DocumentSerializeOptions = {},
): string {
  assertFormat(document.format, "document");
  const format = options.format ?? document.format;
  if (format !== document.format) {
    throw new DocumentConversionError({
      from: document.format,
      to: format,
      message: "serializeDocument is format-preserving; use convertDocument",
    });
  }
  return SERIALIZERS[format](document.data, options.pretty === true);
}

/** Convert raw text between formats under an explicit semantic profile. */
export function convertDocument(input: string, options: DocumentConvertOptions): string {
  const { from, to, profile } = options;
  assertFormat(from, "from");
  assertFormat(to, "to");
  const document = parseDocument(input, {
    format: from,
    ...(options.strict !== undefined ? { strict: options.strict } : {}),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.limits !== undefined ? { limits: options.limits } : {}),
  });
  if (from === to) return serializeDocument(document, { pretty: true });

  const fail = (message: string): never => {
    throw new DocumentConversionError({ from, to, profile, message });
  };
  if (profile === "ticket") {
    if (from === "md" && to === "json") return serializeJson(document, true);
    if (from === "json" && to === "md") {
      const value: unknown = document.data;
      if (
        typeof value !== "object" || value === null || !("format" in value)
        || value.format !== "md" || !("data" in value)
      ) {
        fail("ticket profile needs JSON produced by parseDocument(<ticket.md>)");
      }
      return serializeMarkdown((value as { data: unknown; }).data);
    }
    fail("ticket profile converts only md ↔ json");
  }
  if (profile === "data") {
    if (!DATA_FORMATS.includes(from) || !DATA_FORMATS.includes(to)) {
      fail("data profile supports json, toml and yaml only");
    }
    return SERIALIZERS[to](document.data, true);
  }
  if (profile === "tree") {
    if (!TREE_FORMATS.includes(from) || !TREE_FORMATS.includes(to)) {
      fail("tree profile supports xml, html and json only");
    }
    return SERIALIZERS[to](document.data, true);
  }
  throw new DocumentConversionError({
    from,
    to,
    profile,
    message: "profile is required (ticket, data or tree)",
  });
}
