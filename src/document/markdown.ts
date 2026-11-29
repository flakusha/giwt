// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Markdown uses the lossless ticket document model as its parsed object. */

import {
  parseTicketDocument,
  serializeTicketDocument,
  type TicketDocument,
} from "../tickets/ticket-document";
import { checkTextSize, type DocumentLimits, DocumentParseError, resolveLimits } from "./types";

export function parseMarkdown({
  text,
  strict,
  source,
  format,
  limits,
}: {
  text: string;
  strict: boolean;
  source: string;
  format: "md";
  limits: Partial<DocumentLimits> | undefined;
}): TicketDocument {
  checkTextSize({ text, format, source, limits: resolveLimits(limits) });
  const doc = parseTicketDocument(text);
  if (strict && doc.heading === "") {
    throw new DocumentParseError({
      format,
      source,
      message: "strict Markdown requires an H1 ticket heading",
    });
  }
  return doc;
}

export function serializeMarkdown(data: unknown): string {
  if (
    typeof data !== "object" || data === null || !("lines" in data) || !("fields" in data)
  ) {
    throw new Error("md serialization needs a parsed ticket document object");
  }
  return serializeTicketDocument(data as TicketDocument);
}
