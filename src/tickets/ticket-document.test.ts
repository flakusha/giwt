// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  documentFieldValue,
  parseTicketDocument,
  serializeTicketDocument,
  ticketDocumentFromEntry,
} from "./ticket-document";

const TICKETS_DIR = join(import.meta.dir, "../../.plan/tickets");

describe("ticket document ⇄ object roundtrip", () => {
  test("parse → serialize → parse is a fixed point for every filed ticket", () => {
    const files = readdirSync(TICKETS_DIR).filter((name) => name.endsWith(".md"));
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const text = readFileSync(join(TICKETS_DIR, file), "utf8");
      const once = serializeTicketDocument(parseTicketDocument(text));
      if (once !== text) throw new Error(`roundtrip mismatch: ${file}`);
      expect(serializeTicketDocument(parseTicketDocument(once))).toBe(once);
    }
  });

  test("preserves SPDX, fenced Status-looking lines, field spellings and trailing bytes", () => {
    const text = [
      "<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->",
      "",
      "# BUG: fence-blind",
      "",
      "**Status:** In Progress",
      "**Status**: Done",
      "**Epic**: epic-x",
      "**Caveats:** TOCTOU, rollback",
      "",
      "**Summary:**",
      "",
      "```md",
      "**Status:** fake",
      "```",
      "",
      "- [x] Implementation complete",
      "",
      "**Resolved:** 2026-11-29T00:00:00.000Z verified",
      "",
    ].join("\n");
    const doc = parseTicketDocument(text);
    expect(serializeTicketDocument(doc)).toBe(text);
    expect(doc.lines.slice(0, 2)).toEqual([
      "<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->",
      "",
    ]);
    expect(doc.fields.map((f) => f.name)).toEqual([
      "Status",
      "Status",
      "Epic",
      "Caveats",
      "Summary",
      "Resolved",
    ]);
    expect(documentFieldValue(doc, "EPIC")).toBe("epic-x");
    expect(documentFieldValue(doc, "Resolved")).toBe("2026-11-29T00:00:00.000Z verified");
    expect(doc.fields.some((f) => f.value === "fake")).toBe(false); // fenced status is content
    expect(serializeTicketDocument(parseTicketDocument(text.replace(/\n$/, ""))))
      .toBe(text.replace(/\n$/, ""));
  });

  test("index entry → document object → markdown carries canonical fields and body", () => {
    const doc = ticketDocumentFromEntry({
      entry: {
        type: "TASK",
        title: "convert docs",
        status: "done",
        priority: "high",
        epic: "epic-x",
        project: "giwt",
        tags: ["serializer", "roundtrip"],
        git_issue: "abc1234",
      },
      body: "First paragraph.\n\n- [x] Implementation complete",
    });
    const md = serializeTicketDocument(doc);
    expect(md).toContain("# TASK: convert docs");
    expect(md).toContain("**Status:** Done");
    expect(md).toContain("**Tags:** serializer, roundtrip");
    expect(md).toContain("git issue: abc1234");
    expect(documentFieldValue(parseTicketDocument(md), "Status")).toBe("Done");
    expect(serializeTicketDocument(parseTicketDocument(md))).toBe(md);
  });
});
