// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, test } from "bun:test";
import {
  convertDocument,
  DOCUMENT_FORMATS,
  DocumentConversionError,
  type DocumentFormat,
  DocumentParseError,
  parseDocument,
  serializeDocument,
} from "./index";

describe("strict document parse / serialize", () => {
  const fixtures: Array<{ format: DocumentFormat; text: string; }> = [
    { format: "md", text: "# TASK: roundtrip\n\n**Status:** Done\n\n**Summary:**\n\nbody prose\n" },
    { format: "json", text: "{\"name\":\"demo\",\"count\":2,\"ok\":true}\n" },
    { format: "toml", text: "title = \"demo\"\ncount = 2\n" },
    { format: "yaml", text: "name: demo\ncount: 2\nitems:\n  - a\n  - b\n" },
    {
      format: "xml",
      text: "<?xml version=\"1.0\"?><root id=\"7\"><child>hello</child><empty/></root>",
    },
    {
      format: "html",
      text: "<!DOCTYPE html><html><body><p class=\"x\">hi<br></p></body></html>",
    },
  ];

  test("every format is registered", () => {
    expect(DOCUMENT_FORMATS).toEqual(["md", "xml", "html", "toml", "json", "yaml"]);
  });

  for (const { format, text } of fixtures) {
    test(`${format}: parse → serialize → parse is a fixed point`, () => {
      const doc = parseDocument(text, { format, source: "fixture" });
      const once = serializeDocument(doc);
      const reparsed = parseDocument(once, { format, source: "serialized" });
      // parse5 normalizes implicit html/head nodes, so compare serialized
      // bytes for HTML; all data formats compare the parsed object too.
      if (format !== "html") expect(reparsed.data).toEqual(doc.data);
      expect(serializeDocument(reparsed)).toBe(once);
      if (format === "md") expect(once).toBe(text); // byte lossless
    });
  }

  test("markdown keeps body prose, field spellings and fenced lookalikes", () => {
    const text = [
      "# BUG: fence",
      "",
      "**Status**: Done",
      "**Caveats:** TOCTOU",
      "",
      "```md",
      "**Status:** fake",
      "```",
      "",
      "git issue: abc1234",
      "",
    ].join("\n");
    expect(serializeDocument(parseDocument(text, { format: "md" }))).toBe(text);
  });

  test("strict mode rejects malformed input with a typed, positioned error", () => {
    const bad: Array<{ format: DocumentFormat; text: string; }> = [
      { format: "json", text: "{\"a\":1,\"a\":2}" },
      { format: "json", text: "{\"__proto__\":{}}" },
      { format: "toml", text: "[doctor\njobs = 1\n" },
      { format: "yaml", text: "name: first\nname: second\n" },
      { format: "xml", text: "<a/><b/>" },
      { format: "html", text: "<p>x</div>" },
      { format: "md", text: "no heading here" },
    ];
    for (const item of bad) {
      let error: unknown;
      try {
        parseDocument(item.text, { format: item.format, source: "bad" });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(DocumentParseError);
      expect((error as DocumentParseError).format).toBe(item.format);
      expect((error as DocumentParseError).line).toBeGreaterThan(0);
    }
    expect(parseDocument("no heading", { format: "md", strict: false }).data).toBeTruthy();
    expect(parseDocument("name: first\nname: second\n", { format: "yaml", strict: false }).data)
      .toEqual({ name: "second" });
    expect(() => parseDocument("abcdef", { format: "json", limits: { maxBytes: 3 } }))
      .toThrow(DocumentParseError);
  });

  test("error paths refuse invalid input and unsupported conversions", () => {
    expect(() => parseDocument("{oops", { format: "json", source: "bad" }))
      .toThrow(DocumentParseError);
    expect(() => parseDocument("<div><span>x</span>", { format: "html" }))
      .toThrow(DocumentParseError);
    expect(() => parseDocument("a:\n  b: c\n", { format: "yaml", limits: { maxDepth: 0 } }))
      .toThrow(DocumentParseError);
    expect(() => parseDocument("", { format: "bogus" as never })).toThrow(/unknown parse format/);
    expect(() =>
      serializeDocument({ format: "md", data: {}, source: undefined }, { format: "json" })
    )
      .toThrow(DocumentConversionError);
    expect(() => serializeDocument({ format: "toml", data: [1], source: undefined }))
      .toThrow(/object at the root/);
    expect(() => serializeDocument({ format: "md", data: {}, source: undefined }))
      .toThrow(/parsed ticket document/);
    expect(() => convertDocument("{}", { from: "json", to: "md", profile: "ticket" }))
      .toThrow(DocumentConversionError);
    expect(() => convertDocument("# TASK: x\n", { from: "md", to: "yaml", profile: "ticket" }))
      .toThrow(DocumentConversionError);
    expect(() => convertDocument("{}", { from: "json", to: "yaml", profile: "tree" }))
      .toThrow(DocumentConversionError);
  });
});

describe("explicit cross-format profiles", () => {
  const data = { name: "demo", count: 2, ok: true };
  const json = JSON.stringify(data);

  test("data profile round-trips json → yaml → toml → json", () => {
    const yaml = convertDocument(json, { from: "json", to: "yaml", profile: "data" });
    expect(parseDocument(yaml, { format: "yaml" }).data).toEqual(data);
    const toml = convertDocument(yaml, { from: "yaml", to: "toml", profile: "data" });
    expect(parseDocument(toml, { format: "toml" }).data).toEqual(data);
    expect(JSON.parse(convertDocument(toml, { from: "toml", to: "json", profile: "data" })))
      .toEqual(data);
  });

  test("ticket profile round-trips md → json → md byte-for-byte", () => {
    const md = "# TASK: convert\n\n**Status:** In Progress\n\n**Summary:**\n\nbody\n";
    const envelope = convertDocument(md, { from: "md", to: "json", profile: "ticket" });
    expect(convertDocument(envelope, { from: "json", to: "md", profile: "ticket" })).toBe(md);
  });

  test("tree profile round-trips xml → json → xml", () => {
    const xml = "<root id=\"1\"><child>text</child></root>";
    const tree = convertDocument(xml, { from: "xml", to: "json", profile: "tree" });
    const back = convertDocument(tree, { from: "json", to: "xml", profile: "tree" });
    expect(parseDocument(back, { format: "xml" }).data)
      .toEqual(parseDocument(xml, { format: "xml" }).data);
  });

  test("a missing or invalid profile refuses instead of guessing", () => {
    expect(() => convertDocument(json, { from: "json", to: "yaml" } as never))
      .toThrow(DocumentConversionError);
    expect(() => convertDocument(json, { from: "json", to: "xml", profile: "data" }))
      .toThrow(DocumentConversionError);
  });
});
