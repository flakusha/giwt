// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Shared contract for the strict document parse/serialize/convert API. */

export type DocumentFormat = "md" | "xml" | "html" | "toml" | "json" | "yaml";

export const DOCUMENT_FORMATS: readonly DocumentFormat[] = [
  "md",
  "xml",
  "html",
  "toml",
  "json",
  "yaml",
];

export interface DocumentSource {
  name: string;
  text: string;
}

/** Format-tagged object with the original source attached when supplied. */
export interface DocumentObject<T = unknown> {
  format: DocumentFormat;
  data: T;
  source: DocumentSource | undefined;
}

export interface DocumentLimits {
  maxBytes: number;
  maxDepth: number;
  maxNodes: number;
}

export const DEFAULT_DOCUMENT_LIMITS: DocumentLimits = {
  maxBytes: 1_000_000,
  maxDepth: 64,
  maxNodes: 100_000,
};

export interface DocumentParseOptions {
  format: DocumentFormat;
  /** Strict by default: malformed input throws, never warns-and-defaults. */
  strict?: boolean;
  source?: DocumentSource | string;
  limits?: Partial<DocumentLimits>;
}

export interface DocumentSerializeOptions {
  /** Serialization must match the document's format; use convertDocument otherwise. */
  format?: DocumentFormat;
  pretty?: boolean;
}

export type ConversionProfile = "ticket" | "data" | "tree";

export interface DocumentConvertOptions {
  from: DocumentFormat;
  to: DocumentFormat;
  /** Required: arbitrary cross-format conversion has no implicit semantics. */
  profile: ConversionProfile;
  strict?: boolean;
  source?: DocumentSource | string;
  limits?: Partial<DocumentLimits>;
}

/** Typed parse failure: format, source position and offending source name. */
export class DocumentParseError extends Error {
  readonly format: DocumentFormat;
  readonly source: string;
  readonly line: number;
  readonly column: number;
  readonly path: string | undefined;

  constructor({
    format,
    message,
    offset = 0,
    text = "",
    source = "<input>",
    path,
  }: {
    format: DocumentFormat;
    message: string;
    offset?: number;
    text?: string;
    source?: string;
    path?: string;
  }) {
    const { line, column } = lineColumn(text, offset);
    super(`${format} parse error at ${source}:${line}:${column}: ${message}`);
    this.name = "DocumentParseError";
    this.format = format;
    this.source = source;
    this.line = line;
    this.column = column;
    this.path = path;
  }
}

/** Typed conversion failure: names the formats and the missing/forbidden profile. */
export class DocumentConversionError extends Error {
  readonly from: DocumentFormat;
  readonly to: DocumentFormat;
  readonly profile: ConversionProfile | undefined;

  constructor({
    from,
    to,
    profile,
    message,
  }: {
    from: DocumentFormat;
    to: DocumentFormat;
    profile?: ConversionProfile;
    message: string;
  }) {
    super(`${from} → ${to} conversion failed (${profile ?? "no profile"}): ${message}`);
    this.name = "DocumentConversionError";
    this.from = from;
    this.to = to;
    this.profile = profile;
  }
}

export function lineColumn(text: string, offset: number): { line: number; column: number; } {
  const before = text.slice(0, Math.max(0, offset));
  return { line: before.split("\n").length, column: offset - before.lastIndexOf("\n") };
}

export function resolveLimits(limits: Partial<DocumentLimits> | undefined): DocumentLimits {
  return {
    maxBytes: limits?.maxBytes ?? DEFAULT_DOCUMENT_LIMITS.maxBytes,
    maxDepth: limits?.maxDepth ?? DEFAULT_DOCUMENT_LIMITS.maxDepth,
    maxNodes: limits?.maxNodes ?? DEFAULT_DOCUMENT_LIMITS.maxNodes,
  };
}

/** Input-size gate shared by every format parser. */
export function checkTextSize({
  text,
  format,
  source,
  limits,
}: {
  text: string;
  format: DocumentFormat;
  source: string;
  limits: DocumentLimits;
}): void {
  if (Buffer.byteLength(text, "utf8") > limits.maxBytes) {
    throw new DocumentParseError({
      format,
      source,
      message: `input exceeds maxBytes (${limits.maxBytes})`,
    });
  }
}
