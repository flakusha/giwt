// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Warn-only corpus gates: unknown headers, title drift, caveats coverage.
 * The contract is asserted negatively throughout — these gates NEVER fail:
 * every finding is warn-level, on fixtures and on the repo's own corpus.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateToShards } from "../../tickets/index-store";
import { checkCaveatsCoverage, checkTitleDrift, checkUnknownHeaders } from "./corpus-gates";

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "giwt-corpus-gates-"));
  const tickets = join(root, "tickets");
  mkdirSync(tickets, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(tickets, name), body);
  }
  return tickets;
}

const KNOWN_TICKET = `# TASK: known headers pass

**Status:** Not Started
**Priority:** medium
**Effort:** Small
**Tags:** validate
**Caveats:** TOCTOU, security

**Summary:**

Body here.

**Context:**

Why.

**Acceptance Criteria:**

- [ ] Done
`;

describe("checkUnknownHeaders", () => {
  test("known vocabulary passes, including case and colon-outside-bold variants", () => {
    const tickets = fixture({
      "TASK-known.md": KNOWN_TICKET,
      "TASK-variants.md":
        `# TASK: variants\n\n**status:** Not Started\n**EPIC**: epic-a.md\n- **tags:** a, b\n**Resolved:** 2026-01-01\n`,
    });
    try {
      expect(checkUnknownHeaders(tickets)).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("Linear-Id is known ticket header vocabulary", () => {
    const tickets = fixture({
      "TASK-linear.md": KNOWN_TICKET.replace(
        "**Tags:** validate",
        "**Tags:** validate\n**Linear-Id**: ENG-123",
      ),
    });
    try {
      expect(checkUnknownHeaders(tickets)).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("unknown headers warn (never error), one finding per header per file", () => {
    const tickets = fixture({
      "TASK-odd.md":
        `# TASK: odd\n\n**Status:** Not Started\n**Owner:** alice\n**Severity:** high\n**Owner:** bob\n`,
    });
    try {
      const findings = checkUnknownHeaders(tickets);
      expect(findings.length).toBe(2);
      expect(findings.every((f) => f.level === "warn" && f.gate === "format")).toBe(true);
      expect(findings.some((f) => f.message.includes("**Owner:**"))).toBe(true);
      expect(findings.some((f) => f.message.includes("**Severity:**"))).toBe(true);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("fenced headers are not vocabulary (reproduction examples stay silent)", () => {
    const tickets = fixture({
      "TASK-fenced.md":
        `# TASK: fenced\n\n**Status:** Not Started\n\n\`\`\`md\n**Whatever:** docs\n\`\`\`\n`,
    });
    try {
      expect(checkUnknownHeaders(tickets)).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("respects the diff-scope include predicate", () => {
    const tickets = fixture({
      "TASK-odd.md": `# TASK: odd\n\n**Status:** Not Started\n**Owner:** alice\n`,
    });
    try {
      expect(checkUnknownHeaders(tickets, () => false)).toEqual([]);
      expect(checkUnknownHeaders(tickets, (f) => f === "TASK-odd.md").length).toBe(1);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });
});

describe("checkTitleDrift", () => {
  test("matching slug, H1, and index title is clean", () => {
    const tickets = fixture({
      "TASK-hello-world.md": KNOWN_TICKET.replace(
        "# TASK: known headers pass",
        "# TASK: hello world",
      ),
      "index.json": JSON.stringify({ "TASK-HELLO-WORLD": { title: "hello world" } }),
    });
    try {
      expect(checkTitleDrift(tickets)).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("slug/H1 mismatch warns; truncated filename slugs pass", () => {
    const tickets = fixture({
      "TASK-totally-different.md": KNOWN_TICKET,
      "TASK-known-headers-pass-with-a-much-longer-title-than-the-fi.md": KNOWN_TICKET.replace(
        "# TASK: known headers pass",
        "# TASK: known headers pass with a much longer title than the filename keeps",
      ),
    });
    try {
      const findings = checkTitleDrift(tickets);
      expect(findings.every((f) => f.level === "warn" && f.gate === "format")).toBe(true);
      expect(findings.some((f) => f.message.includes("TASK-totally-different.md"))).toBe(true);
      expect(
        findings.some((f) =>
          f.message.includes("TASK-known-headers-pass-with-a-much-longer-title-than-the-fi.md")
        ),
      ).toBe(false);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("index title disagreeing with the H1 warns", () => {
    const tickets = fixture({
      "TASK-known-headers-pass.md": KNOWN_TICKET,
      "index.json": JSON.stringify({ "TASK-KNOWN-HEADERS-PASS": { title: "TASK: stale title" } }),
    });
    try {
      const findings = checkTitleDrift(tickets);
      expect(findings.length).toBe(1);
      expect(findings[0]!.level).toBe("warn");
      expect(findings[0]!.message).toContain("index title differs");
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("sharded index titles are read through the shared store", () => {
    const tickets = fixture({
      "TASK-known-headers-pass.md": KNOWN_TICKET,
      "index.json": JSON.stringify({ "TASK-KNOWN-HEADERS-PASS": { title: "TASK: stale title" } }),
    });
    try {
      migrateToShards(tickets);
      expect(existsSync(join(tickets, "index.json"))).toBe(false);
      const findings = checkTitleDrift(tickets);
      expect(findings.some((f) => f.message.includes("index title differs"))).toBe(true);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("missing or corrupt index.json stays silent (the tickets gate owns index health)", () => {
    const tickets = fixture({ "TASK-known-headers-pass.md": KNOWN_TICKET });
    try {
      expect(checkTitleDrift(tickets)).toEqual([]);
      writeFileSync(join(tickets, "index.json"), "{nope");
      expect(checkTitleDrift(tickets)).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });
});

describe("checkCaveatsCoverage", () => {
  test("reports one warn-level metric finding with required-type split", () => {
    const tickets = fixture({
      "TASK-with.md": KNOWN_TICKET,
      "TASK-without.md": KNOWN_TICKET.replace("**Caveats:** TOCTOU, security\n", ""),
      "INFRA-infra.md": KNOWN_TICKET,
    });
    try {
      const findings = checkCaveatsCoverage(tickets);
      expect(findings.length).toBe(1);
      expect(findings[0]!.level).toBe("warn");
      expect(findings[0]!.gate).toBe("format");
      expect(findings[0]!.message).toContain("2/3 tickets (67%)");
      expect(findings[0]!.message).toContain("1/2 FEAT/TASK/BUG");
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });

  test("empty or missing dir yields no findings", () => {
    const tickets = fixture({});
    try {
      expect(checkCaveatsCoverage(tickets)).toEqual([]);
      expect(checkCaveatsCoverage(join(tickets, "nope"))).toEqual([]);
    } finally {
      rmSync(join(tickets, ".."), { recursive: true, force: true });
    }
  });
});

describe("corpus smoke (giwt's own .plan/tickets)", () => {
  const corpus = join(import.meta.dir, "../../../.plan/tickets");
  test("all three checks stay warn-only on the real corpus", () => {
    for (const findings of [checkUnknownHeaders(corpus), checkTitleDrift(corpus)]) {
      expect(findings.every((f) => f.level === "warn")).toBe(true);
    }
    const coverage = checkCaveatsCoverage(corpus);
    expect(coverage.length).toBe(1);
    expect(coverage[0]!.level).toBe("warn");
  });
});
