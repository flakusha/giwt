// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Strict JSON codec: syntax errors, duplicate keys and prototype-pollution keys. */

import {
  checkTextSize,
  type DocumentLimits,
  DocumentParseError,
  lineColumn,
  resolveLimits,
} from "./types";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FORMAT = "json" as const;

/**
 * Scan key tokens (a JSON string immediately followed by `:`). JSON.parse
 * already rejected syntax errors; this pass adds the strictness it lacks:
 * duplicate keys and prototype-pollution property names.
 */
function checkKeys({
  text,
  source,
  strict,
}: {
  text: string;
  source: string;
  strict: boolean;
}): void {
  if (!strict) return;
  const objects: Set<string>[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") {
      objects.push(new Set());
      i++;
      continue;
    }
    if (ch === "}") {
      objects.pop();
      i++;
      continue;
    }
    if (ch !== "\"") {
      i++;
      continue;
    }
    const start = i++;
    while (i < text.length && text[i] !== "\"") {
      if (text[i] === "\\") i++;
      i++;
    }
    const key = JSON.parse(text.slice(start, ++i)) as string;
    let next = i;
    while (/\s/.test(text[next] ?? "")) next++;
    if (text[next] !== ":") continue; // string value, not a key
    const { line, column } = lineColumn(text, start);
    if (UNSAFE_KEYS.has(key)) {
      throw new DocumentParseError({
        format: FORMAT,
        source,
        message: `unsafe key '${key}'`,
        offset: start,
        text,
      });
    }
    const scope = objects.at(-1);
    if (scope?.has(key)) {
      throw new DocumentParseError({
        format: FORMAT,
        source,
        message: `duplicate key '${key}' at ${line}:${column}`,
        offset: start,
        text,
      });
    }
    scope?.add(key);
  }
}

export function parseJson({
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
  checkTextSize({ text, format: FORMAT, source, limits: resolveLimits(limits) });
  checkKeys({ text, source, strict });
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new DocumentParseError({
      format: FORMAT,
      source,
      message: error instanceof Error ? error.message : String(error),
      text,
    });
  }
}

export function serializeJson(data: unknown, pretty: boolean): string {
  return JSON.stringify(data, null, pretty ? 2 : 0);
}
