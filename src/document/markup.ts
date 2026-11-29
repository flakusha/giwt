// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors
// size-allow: 300

/**
 * XML/HTML parsing via maintained libraries (@xmldom/xmldom, parse5) with
 * giwt's strictness, position and resource-limit envelope on top. XML is
 * mapped to a plain ordered tree (JSON-safe); HTML keeps parse5's AST.
 */

import { DOMParser, type Element, type Node } from "@xmldom/xmldom";
import {
  type DefaultTreeAdapterMap,
  parse as parseHtml5,
  serialize as serializeHtml5,
} from "parse5";
import { checkTextSize, type DocumentLimits, DocumentParseError, resolveLimits } from "./types";

export interface MarkupElement {
  type: "element";
  name: string;
  attributes: Record<string, string>;
  children: MarkupNode[];
  value: string;
}
export interface MarkupLeaf {
  type: "text" | "comment" | "declaration";
  value: string;
}
export type MarkupNode = MarkupElement | MarkupLeaf;
export interface MarkupDocument {
  roots: MarkupNode[];
}

const STRICT_HTML_ERRORS = new Set<string>([
  "duplicate-attribute",
  "end-tag-without-matching-open-element",
  "non-void-html-element-start-tag-with-trailing-solidus",
]);
const HTML_VOIDS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/**
 * ponytail: naive tag scan — strict mode rejects implicit closes and tags
 * inside script/comment text. Upgrade to a token-aware scan if lenient
 * real-world HTML ever needs the strict profile.
 */
function checkHtmlTags({ text, source }: { text: string; source: string; }): void {
  const stack: string[] = [];
  for (const match of text.matchAll(/<\/?([a-zA-Z][\w-]*)[^>]*>/g)) {
    const token = match[0];
    const name = match[1]!.toLowerCase();
    if (token.startsWith("</")) {
      if (stack.pop() !== name) {
        failFormat({
          format: "html",
          source,
          message: `unexpected closing tag '${name}'`,
          text,
        });
      }
    } else if (!HTML_VOIDS.has(name) && !token.endsWith("/>")) {
      stack.push(name);
    }
  }
  if (stack.length > 0) {
    failFormat({
      format: "html",
      source,
      message: `unclosed element '${stack.at(-1)}'`,
      text,
    });
  }
}

function failFormat({
  format,
  source,
  message,
  text,
  offset = 0,
}: {
  format: "xml" | "html";
  source: string;
  message: string;
  text: string;
  offset?: number;
}): never {
  throw new DocumentParseError({ format, source, message, text, offset });
}

function checkBudget({
  roots,
  maxDepth,
  maxNodes,
  format,
  source,
  text,
}: {
  roots: readonly unknown[];
  maxDepth: number;
  maxNodes: number;
  format: "xml" | "html";
  source: string;
  text: string;
}): void {
  let count = 0;
  const walk = (node: unknown, depth: number): void => {
    if (depth > maxDepth || ++count > maxNodes) {
      failFormat({ format, source, message: "node budget exceeded", text });
    }
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    const children = (record["children"] ?? record["childNodes"]) as unknown[] | undefined;
    if (Array.isArray(children)) { for (const child of children) walk(child, depth + 1); }
  };
  for (const root of roots) walk(root, 0);
}

function fromDom(node: Node): MarkupNode {
  if (node.nodeType === 1) {
    const element = node as Element;
    const attributes: Record<string, string> = {};
    for (let i = 0; i < element.attributes.length; i++) {
      const attr = element.attributes.item(i);
      if (attr !== null) attributes[attr.name] = attr.value;
    }
    const children: MarkupNode[] = [];
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes.item(i);
      if (child !== null) children.push(fromDom(child));
    }
    return {
      type: "element",
      name: node.nodeName,
      attributes,
      children,
      value: "",
    };
  }
  if (node.nodeType === 3) return { type: "text", value: node.nodeValue ?? "" };
  if (node.nodeType === 8) return { type: "comment", value: node.nodeValue ?? "" };
  if (node.nodeType === 10) {
    return { type: "declaration", value: `<!DOCTYPE ${node.nodeName}>` };
  }
  return {
    type: "declaration",
    value: `<?${node.nodeName} ${node.nodeValue ?? ""}?>`.replace(/\s+\?>/, "?>"),
  };
}

export function parseXml({
  text,
  strict,
  source,
  limits,
}: {
  text: string;
  strict: boolean;
  source: string;
  limits: Partial<DocumentLimits> | undefined;
}): MarkupDocument {
  const budget = resolveLimits(limits);
  checkTextSize({ text, format: "xml", source, limits: budget });
  const errors: string[] = [];
  let doc: ReturnType<DOMParser["parseFromString"]>;
  try {
    doc = new DOMParser({
      errorHandler: (level, message) => {
        if (level !== "warning") errors.push(message);
      },
    }).parseFromString(text, "text/xml");
  } catch (error) {
    failFormat({
      format: "xml",
      source,
      message: error instanceof Error ? error.message : String(error),
      text,
    });
  }
  if (strict && errors.length > 0) {
    failFormat({ format: "xml", source, message: errors[0]!, text });
  }
  const roots: MarkupNode[] = [];
  for (let i = 0; i < doc.childNodes.length; i++) {
    const child = doc.childNodes.item(i);
    if (child !== null) roots.push(fromDom(child));
  }
  if (strict && roots.filter((node) => node.type === "element").length !== 1) {
    failFormat({ format: "xml", source, message: "expected exactly one root element", text });
  }
  checkBudget({ roots, ...budget, format: "xml", source, text });
  return { roots };
}

/** Deterministic XML emission from the plain tree. */
export function serializeXml(data: unknown): string {
  if (typeof data !== "object" || data === null || !("roots" in data)) {
    throw new Error("xml serialization needs a parsed markup document");
  }
  const escapeText = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escapeAttr = (value: string) => escapeText(value).replace(/"/g, "&quot;");
  const emit = (node: MarkupNode): string => {
    switch (node.type) {
      case "text":
        return escapeText(node.value);
      case "comment":
        return `<!--${node.value}-->`;
      case "declaration":
        return node.value;
      case "element": {
        const attrs = Object.entries(node.attributes)
          .map(([key, value]) => ` ${key}="${escapeAttr(value)}"`)
          .join("");
        const children = node.children.map(emit).join("");
        return children === ""
          ? `<${node.name}${attrs}/>`
          : `<${node.name}${attrs}>${children}</${node.name}>`;
      }
    }
  };
  return (data as MarkupDocument).roots.map(emit).join("");
}

/** HTML parse via parse5; strict mode rejects structural corruption. */
export function parseHtml({
  text,
  strict,
  source,
  limits,
}: {
  text: string;
  strict: boolean;
  source: string;
  limits: Partial<DocumentLimits> | undefined;
}): DefaultTreeAdapterMap["document"] {
  const budget = resolveLimits(limits);
  checkTextSize({ text, format: "html", source, limits: budget });
  if (strict) checkHtmlTags({ text, source });
  let firstError: { code: string; startOffset: number; } | undefined;
  const ast = parseHtml5(text, {
    onParseError: (error) => {
      if (firstError === undefined && STRICT_HTML_ERRORS.has(error.code)) {
        firstError = { code: error.code, startOffset: error.startOffset };
      }
    },
  });
  if (strict && firstError !== undefined) {
    failFormat({
      format: "html",
      source,
      message: `parse5 error '${firstError.code}'`,
      text,
      offset: firstError.startOffset,
    });
  }
  checkBudget({ roots: ast.childNodes, ...budget, format: "html", source, text });
  return ast;
}

export function serializeHtml(data: unknown): string {
  if (typeof data !== "object" || data === null || !("childNodes" in data)) {
    throw new Error("html serialization needs a parse5 document");
  }
  return serializeHtml5(data as DefaultTreeAdapterMap["document"]);
}
