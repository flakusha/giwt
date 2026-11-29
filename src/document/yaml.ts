// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Strict YAML codec backed by the maintained `yaml` parser. */

import { LineCounter, parseDocument, stringify } from "yaml";
import { checkTextSize, type DocumentLimits, DocumentParseError, resolveLimits } from "./types";

const FORMAT = "yaml" as const;

export function parseYaml({
  text,
  strict,
  source,
  limits,
}: {
  text: string;
  strict: boolean;
  source: string;
  limits: Partial<DocumentLimits> | undefined;
}): unknown {
  const budget = resolveLimits(limits);
  checkTextSize({ text, format: FORMAT, source, limits: budget });
  const counter = new LineCounter();
  const doc = parseDocument(text, {
    uniqueKeys: strict,
    strict,
    lineCounter: counter,
    prettyErrors: false,
  });
  const first = doc.errors[0];
  if (first !== undefined) {
    const pos = first.linePos?.[0];
    const lines = text.split("\n");
    const offset = lines.slice(0, (pos?.line ?? 1) - 1)
      .reduce((sum, line) => sum + line.length + 1, 0) + (pos?.col ?? 1) - 1;
    throw new DocumentParseError({
      format: FORMAT,
      source,
      message: first.message,
      offset,
      text,
    });
  }
  const value = doc.toJS({ maxAliasCount: strict ? 0 : 100 }) as unknown;
  checkTree({
    value,
    maxDepth: budget.maxDepth,
    maxNodes: budget.maxNodes,
    fail: (message) => {
      throw new DocumentParseError({ format: FORMAT, source, message, text });
    },
  });
  return value;
}

/** Deterministic block YAML with stable key order and a fixed newline policy. */
export function serializeYaml(data: unknown): string {
  return stringify(data, { indent: 2, lineWidth: 0, simpleKeys: true });
}

/** Resource limits at the parse boundary, independent of the parser library. */
function checkTree({
  value,
  maxDepth,
  maxNodes,
  fail,
  depth = 0,
}: {
  value: unknown;
  maxDepth: number;
  maxNodes: number;
  fail: (message: string) => never;
  depth?: number;
}): void {
  if (depth > maxDepth) fail("depth budget exceeded");
  if (--maxNodes < 0) fail("node budget exceeded");
  if (Array.isArray(value)) {
    for (const item of value) {
      checkTree({ value: item, maxDepth, maxNodes, fail, depth: depth + 1 });
    }
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) {
      checkTree({ value: item, maxDepth, maxNodes, fail, depth: depth + 1 });
    }
  }
}
