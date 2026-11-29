// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** TOML data codec: Bun's strict parser plus deterministic stringify. */

import { checkTextSize, type DocumentLimits, DocumentParseError, resolveLimits } from "./types";

const FORMAT = "toml" as const;

export function parseToml({
  text,
  source,
  limits,
}: {
  text: string;
  strict: boolean;
  source: string;
  limits: Partial<DocumentLimits> | undefined;
}): unknown {
  checkTextSize({ text, format: FORMAT, source, limits: resolveLimits(limits) });
  try {
    return Bun.TOML.parse(text) as unknown;
  } catch (error) {
    throw new DocumentParseError({
      format: FORMAT,
      source,
      message: error instanceof Error ? error.message : String(error),
      text,
    });
  }
}

export function serializeToml(data: unknown): string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("TOML serialization needs an object at the root");
  }
  try {
    return Bun.TOML.stringify(data as Record<string, unknown>) ?? "";
  } catch (error) {
    throw new Error(
      `TOML serialization failed: ${error instanceof Error ? error.message : error}`,
      { cause: error },
    );
  }
}
