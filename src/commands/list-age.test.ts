// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, it } from "bun:test";
import { commitAge, parseStaleAfter } from "./list-age";

describe("parseStaleAfter", () => {
  it("parses every unit and rejects unknown shapes", () => {
    expect(parseStaleAfter("2s")).toBe(2000);
    expect(parseStaleAfter("3m")).toBe(180_000);
    expect(parseStaleAfter("4h")).toBe(14_400_000);
    expect(parseStaleAfter("1d")).toBe(86_400_000);
    expect(() => parseStaleAfter("5w")).toThrow("<n><s|m|h|d>");
  });
});

describe("commitAge", () => {
  it("returns nulls for a missing ref and never fabricates a date", () => {
    const age = commitAge({ repoRoot: process.cwd(), branch: "no-such-branch-giwt-test", now: 0 });
    expect(age).toEqual({ lastCommitAt: null, ageDays: null, ageMs: null });
  });
});
