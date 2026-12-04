// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Tests for src/plan/validate.ts — comprehensive .plan/ validator.
 *
 * Resource contract (parallel-safe): every test owns a mkdtemp fixture.
 */

import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitSync, isolatedGitEnv } from "../utils/git";
import { scratchRoot } from "../utils/scratch-tmp";
import { resolveStatus, STATUS_ENUM } from "./status-vocab";
import {
  ALL_GATES,
  FIXABLE_GATES,
  type GateName,
  MAX_LISTED_FINDINGS,
  renderUnfixableGates,
  renderValidateSummary,
  resolveFromRoot,
  runValidate,
} from "./validate";

interface Fixture {
  root: string;
  planDir: string;
  ticketsDir: string;
  epicsDir: string;
  backlogDir: string;
  codeMapPath: string;
  epicsIndexPath: string;
  cleanup: () => void;
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(scratchRoot(), "giwt-validate-"));
  const planDir = join(root, ".plan");
  const ticketsDir = join(planDir, "tickets");
  const epicsDir = join(planDir, "epics");
  const backlogDir = join(planDir, "backlog");
  mkdirSync(ticketsDir, { recursive: true });
  mkdirSync(epicsDir, { recursive: true });
  mkdirSync(backlogDir, { recursive: true });
  return {
    root,
    planDir,
    ticketsDir,
    epicsDir,
    backlogDir,
    codeMapPath: join(planDir, "code-map.json"),
    epicsIndexPath: join(planDir, "epics-index.md"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

interface WriteTicketOpts {
  fx: Fixture;
  name: string;
  sections?: string[];
}

function writeTicket({
  fx,
  name,
  sections = [
    "Status",
    "Priority",
    "Effort",
    "Summary",
    "Context",
    "Acceptance Criteria",
  ],
}: WriteTicketOpts): void {
  const content = `# ${name}\n\n${sections.map((s) => `**${s}:** value`).join("\n")}\n`;
  writeFileSync(join(fx.ticketsDir, name), content);
}

interface WriteEpicOpts {
  fx: Fixture;
  name: string;
  sections?: string[];
}

function writeEpic({
  fx,
  name,
  sections = ["Status", "Priority", "Effort", "Type", "Tags", "Overview"],
}: WriteEpicOpts): void {
  const content = `# EPIC: ${name}\n\n${
    sections.map((s) => `**${s}:** value`).join("\n")
  }\n\n## Overview\n\nText.\n`;
  writeFileSync(join(fx.epicsDir, name), content);
}

// ── ALL_GATES ───────────────────────────────────────────────────

describe("ALL_GATES", () => {
  test("contains all expected gates", () => {
    expect(ALL_GATES).toContain("format");
    expect(ALL_GATES).toContain("linkage");
    expect(ALL_GATES).toContain("backlog");
    expect(ALL_GATES).toContain("tickets");
    expect(ALL_GATES).toContain("code-map");
    expect(ALL_GATES).toContain("links");
    expect(ALL_GATES).toContain("spdx");
    expect(ALL_GATES).toContain("naming");
    expect(ALL_GATES).toContain("epics-doc");
    expect(ALL_GATES).toContain("matrix");
    expect(ALL_GATES).toContain("status-vocab");
    expect(ALL_GATES).toContain("interconnect");
    expect(ALL_GATES).toHaveLength(12);
  });
});

describe("validate / unknown gates", () => {
  test("rejects unknown gate name instead of passing vacuously", () => {
    const fx = makeFixture();
    try {
      expect(() =>
        runValidate({
          projectRoot: fx.root,
          worktreeRoot: fx.root,
          ticketsDir: fx.ticketsDir,
          epicsDir: fx.epicsDir,
          backlogDir: fx.backlogDir,
          planDir: fx.planDir,
          srcDir: "src",
          codeMapPath: fx.codeMapPath,
          epicsIndexPath: fx.epicsIndexPath,
          mapSources: [],
          linkScanDirs: [],
          backlogIndexFiles: [],
          gates: ["format", "nope"] as GateName[],
          runSync: () => 0,
        })
      ).toThrow(/unknown gate/);
    } finally {
      fx.cleanup();
    }
  });
});

// ── format gate ─────────────────────────────────────────────────

describe("validate / format gate", () => {
  test("passes when all ticket sections present", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-well-formed.md" });
      writeEpic({ fx: fx, name: "epic-good.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const formatResult = result.results.find((r) => r.gate === "format");
      expect(formatResult).toBeDefined();
      expect(formatResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when ticket missing required section", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-bad.md", sections: ["Status", "Priority"] }); // missing Effort, Summary, Context, AC
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const formatResult = result.results.find((r) => r.gate === "format");
      expect(formatResult!.pass).toBe(false);
      expect(formatResult!.findings.length).toBeGreaterThan(0);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when the only Status is inside a fenced code block", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-FENCED.md", sections: ["Priority"] });
      writeFileSync(
        join(fx.ticketsDir, "TASK-FENCED.md"),
        "# TASK-FENCED\n\n```md\n**Status:** Done\n```\n**Priority:** high\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const formatResult = result.results.find((r) => r.gate === "format");
      expect(formatResult!.pass).toBe(false);
      expect(formatResult!.findings.some((f) => f.message.includes("**Status:**"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("warns when tickets dir missing", () => {
    const fx = makeFixture();
    try {
      // Don't write any tickets
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: join(fx.root, "nonexistent"),
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const formatResult = result.results.find((r) => r.gate === "format");
      expect(formatResult!.findings.some((f) => f.level === "warn")).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── linkage gate ────────────────────────────────────────────────

describe("validate / linkage gate", () => {
  test("passes when no linkage to check", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      expect(linkageResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("reports broken epic ref in ticket", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-bad-ref.md" });
      // Override the ticket with an epic ref
      writeFileSync(
        join(fx.ticketsDir, "TASK-bad-ref.md"),
        "# TASK-bad-ref\n\n**Status:** open\n**Priority:** high\n**Effort:** Medium\n**Summary:** test\n**Context:** test\n**Acceptance Criteria:** test\n\n**Epic:** epic-nonexistent.md\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      expect(linkageResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("warns (non-gating) when tickets are not bound to an epic", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-unbound.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      // The aggregated warn finding is present, but the gate still passes:
      // linkage fails on error-level findings only.
      expect(linkageResult!.pass).toBe(true);
      const warn = linkageResult!.findings.find(
        (f) => f.level === "warn" && f.message.includes("not bound to an epic"),
      );
      expect(warn).toBeDefined();
      expect(warn!.message).toContain("1 ticket(s) not bound to an epic");
      expect(warn!.message).toContain("TASK-unbound.md");
    } finally {
      fx.cleanup();
    }
  });

  test("binds both epic spelling variants without a phantom-unbound warning", () => {
    const fx = makeFixture();
    try {
      writeEpic({ fx: fx, name: "epic-real.md" });
      writeFileSync(
        join(fx.ticketsDir, "TASK-EPIC-OUTSIDE.md"),
        "# TASK-EPIC-OUTSIDE\n\n**Status:** open\n**Epic**: epic-real.md\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      expect(linkageResult!.pass).toBe(true);
      expect(linkageResult!.findings.some((f) => f.message.includes("not bound"))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });
});

// ── backlog gate ────────────────────────────────────────────────

describe("validate / backlog gate", () => {
  test("passes cleanly when backlog dir missing (tier files optional)", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: join(fx.root, "nonexistent"),
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["backlog"],
        runSync: () => 0,
      });
      const backlogResult = result.results.find((r) => r.gate === "backlog");
      expect(backlogResult!.pass).toBe(true);
      expect(backlogResult!.findings).toEqual([]);
    } finally {
      fx.cleanup();
    }
  });

  test("passes when backlog in sync", () => {
    const fx = makeFixture();
    try {
      writeFileSync(
        join(fx.backlogDir, "priority.md"),
        `## File map\n\n| [tier](./tier.md) | desc |\n`,
      );
      writeFileSync(join(fx.backlogDir, "tier.md"), "# Tier\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: ["priority.md"],
        gates: ["backlog"],
        runSync: () => 0,
      });
      const backlogResult = result.results.find((r) => r.gate === "backlog");
      expect(backlogResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("reports orphans, phantoms, and outside targets", () => {
    const fx = makeFixture();
    try {
      writeFileSync(
        join(fx.backlogDir, "priority.md"),
        `## File map\n\n| [ghost](./ghost.md) | desc |\n| [outside](../outside.md) | d |\n`,
      );
      writeFileSync(join(fx.backlogDir, "orphan.md"), "# Orphan\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: ["priority.md"],
        gates: ["backlog"],
        runSync: () => 0,
      });
      const backlogResult = result.results.find((r) => r.gate === "backlog");
      expect(backlogResult!.pass).toBe(false);
      expect(backlogResult!.findings.some((f) => f.message.includes("orphan"))).toBe(true);
      expect(backlogResult!.findings.some((f) => f.message.includes("phantom"))).toBe(true);
      expect(backlogResult!.findings.some((f) => f.message.includes("outside"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── tickets gate ────────────────────────────────────────────────

describe("validate / tickets gate", () => {
  test("passes when runSync returns 0", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["tickets"],
        runSync: () => 0,
      });
      const ticketsResult = result.results.find((r) => r.gate === "tickets");
      expect(ticketsResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when runSync returns non-zero", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["tickets"],
        runSync: () => 1,
      });
      const ticketsResult = result.results.find((r) => r.gate === "tickets");
      expect(ticketsResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("forwards diffBase to runSync opts", () => {
    const fx = makeFixture();
    try {
      // diffBase triggers a real git diff — give the fixture a repo + HEAD.
      const git = (...a: string[]) => gitSync(fx.root, ...a);
      git("init", "-q", "-b", "master");
      git("config", "user.email", "giwt-test@example.com");
      git("config", "user.name", "giwt test");
      git("config", "commit.gpgsign", "false");
      git("config", "core.excludesFile", "");
      writeFileSync(join(fx.ticketsDir, "TASK-good.md"), "# TASK-good.md\n");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      const seen: Array<
        { fix: boolean; verbose: boolean; ticketsPath: string; diffBase?: string; }
      > = [];
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["tickets"],
        runSync: (_root, opts) => {
          seen.push(opts);
          return 0;
        },
        diffBase: "HEAD",
      });
      const ticketsResult = result.results.find((r) => r.gate === "tickets");
      expect(ticketsResult!.pass).toBe(true);
      expect(seen).toEqual([
        { fix: false, verbose: false, ticketsPath: fx.ticketsDir, diffBase: "HEAD" },
      ]);
    } finally {
      fx.cleanup();
    }
  });

  test("diffBase makes scoped runSync succeed where unscoped would fail", () => {
    const fx = makeFixture();
    try {
      const git = (...a: string[]) => gitSync(fx.root, ...a);
      git("init", "-q", "-b", "master");
      git("config", "user.email", "giwt-test@example.com");
      git("config", "user.name", "giwt test");
      git("config", "commit.gpgsign", "false");
      git("config", "core.excludesFile", "");
      writeFileSync(join(fx.ticketsDir, "TASK-good.md"), "# TASK-good.md\n");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["tickets"],
        // Fakes a scoped reconcile: clean only when scoped to the diff base.
        runSync: (_root, opts) => (opts.diffBase === "HEAD" ? 0 : 1),
        diffBase: "HEAD",
      });
      const ticketsResult = result.results.find((r) => r.gate === "tickets");
      expect(ticketsResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── spdx gate ──────────────────────────────────────────────────

describe("validate / spdx gate", () => {
  test("passes when all .plan/ files have SPDX", () => {
    const fx = makeFixture();
    try {
      writeFileSync(
        join(fx.ticketsDir, "TASK-good.md"),
        "<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->\n# Good\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["spdx"],
        runSync: () => 0,
      });
      const spdxResult = result.results.find((r) => r.gate === "spdx");
      expect(spdxResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when .plan/ file missing SPDX", () => {
    const fx = makeFixture();
    try {
      writeFileSync(join(fx.ticketsDir, "TASK-bad.md"), "# Bad\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["spdx"],
        runSync: () => 0,
      });
      const spdxResult = result.results.find((r) => r.gate === "spdx");
      expect(spdxResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });
});

// ── naming gate ────────────────────────────────────────────────

describe("validate / naming gate", () => {
  test("passes with valid TYPE-kebab-case.md", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "BUG-foo-bar.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
      });
      const namingResult = result.results.find((r) => r.gate === "naming");
      expect(namingResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("fails with invalid filename", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "lowercase-name.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
      });
      const namingResult = result.results.find((r) => r.gate === "naming");
      expect(namingResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("fails on a case-insensitive filename collision, naming both files", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-foo-bar.md" });
      // Case-only duplicate of the same ticket (loop-lore: 13 UPPERCASE
      // strays beside their lowercase originals broke the docs build).
      writeTicket({ fx: fx, name: "TASK-FOO-BAR.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
      });
      const namingResult = result.results.find((r) => r.gate === "naming");
      expect(namingResult!.pass).toBe(false);
      const collision = namingResult!.findings.find((f) =>
        f.message.includes("case-insensitive filename collision")
      );
      expect(collision).toBeDefined();
      expect(collision!.level).toBe("error");
      expect(collision!.message).toContain("TASK-FOO-BAR.md");
      expect(collision!.message).toContain("TASK-foo-bar.md");
    } finally {
      fx.cleanup();
    }
  });

  test("passes when filenames differ beyond case", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-foo-bar.md" });
      writeTicket({ fx: fx, name: "TASK-foo-baz.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
      });
      const namingResult = result.results.find((r) => r.gate === "naming");
      expect(namingResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── code-map gate ───────────────────────────────────────────────

describe("validate / code-map gate", () => {
  test("fails when code-map.json missing", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["code-map"],
        runSync: () => 0,
      });
      const cmResult = result.results.find((r) => r.gate === "code-map");
      expect(cmResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when code-map.json is stale", () => {
    const fx = makeFixture();
    try {
      writeFileSync(fx.codeMapPath, JSON.stringify({ "src/stale.ts": [] }, null, 2));
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["code-map"],
        runSync: () => 0,
      });
      const cmResult = result.results.find((r) => r.gate === "code-map");
      expect(cmResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("passes when code-map.json matches fresh", () => {
    const fx = makeFixture();
    try {
      // Build and write the map, then validate
      const { buildMap, writeMap } = require("./code-map");
      const map = buildMap(fx.root, []);
      writeMap(fx.codeMapPath, map);
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["code-map"],
        runSync: () => 0,
      });
      const cmResult = result.results.find((r) => r.gate === "code-map");
      expect(cmResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── links gate ──────────────────────────────────────────────────

describe("validate / links gate", () => {
  test("fails when broken links found", () => {
    const fx = makeFixture();
    try {
      mkdirSync(join(fx.root, "docs"), { recursive: true });
      writeFileSync(join(fx.root, "docs/index.md"), "[broken](docs/missing.md)\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: ["docs"],
        backlogIndexFiles: [],
        gates: ["links"],
        runSync: () => 0,
      });
      const linksResult = result.results.find((r) => r.gate === "links");
      expect(linksResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("reports orphan TASK refs and broken comments", () => {
    const fx = makeFixture();
    try {
      mkdirSync(join(fx.root, "src"), { recursive: true });
      writeFileSync(
        join(fx.root, "src/a.ts"),
        "// see docs/spec/missing.md\nexport const x = 1;",
      );
      mkdirSync(join(fx.root, ".plan/epics"), { recursive: true });
      writeFileSync(
        join(fx.root, ".plan/epics/epic.md"),
        "# EPIC: Test\n\nTASK-nonexistent is here\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [".plan"],
        backlogIndexFiles: [],
        gates: ["links"],
        runSync: () => 0,
      });
      const linksResult = result.results.find((r) => r.gate === "links");
      expect(linksResult!.pass).toBe(false);
      expect(linksResult!.findings.some((f) => f.message.includes("orphan TASK"))).toBe(true);
      expect(linksResult!.findings.some((f) => f.message.includes("comment citation"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("passes when no broken links", () => {
    const fx = makeFixture();
    try {
      mkdirSync(join(fx.root, "docs"), { recursive: true });
      writeFileSync(join(fx.root, "docs/target.md"), "# Target");
      writeFileSync(join(fx.root, "docs/index.md"), "[link](docs/target.md)\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: ["docs"],
        backlogIndexFiles: [],
        gates: ["links"],
        runSync: () => 0,
      });
      const linksResult = result.results.find((r) => r.gate === "links");
      expect(linksResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── epics-doc gate ──────────────────────────────────────────────

describe("validate / epics-doc gate", () => {
  test("fails when epics-index.md missing", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["epics-doc"],
        runSync: () => 0,
      });
      const edResult = result.results.find((r) => r.gate === "epics-doc");
      expect(edResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("fails when epics-index.md is stale", () => {
    const fx = makeFixture();
    try {
      writeEpic({ fx: fx, name: "epic-auth.md" });
      writeFileSync(fx.epicsIndexPath, "# Stale content\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["epics-doc"],
        runSync: () => 0,
      });
      const edResult = result.results.find((r) => r.gate === "epics-doc");
      expect(edResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("passes when epics-index.md is fresh", () => {
    const fx = makeFixture();
    try {
      writeEpic({ fx: fx, name: "epic-auth.md" });
      // Generate the index first
      const { genDocs } = require("./gen-docs");
      genDocs({
        epicsDir: fx.epicsDir,
        outPath: fx.epicsIndexPath,
        backlogPath: join(fx.backlogDir, "open.md"),
      });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["epics-doc"],
        runSync: () => 0,
      });
      const edResult = result.results.find((r) => r.gate === "epics-doc");
      expect(edResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── linkage gate: epic → ticket path ───────────────────────────

describe("validate / linkage gate: epic → ticket", () => {
  test("reports broken Linked Tasks file reference", () => {
    const fx = makeFixture();
    try {
      writeFileSync(
        join(fx.epicsDir, "epic-broken.md"),
        "# EPIC: Broken\n\n**Status:** 📋 Planned\n**Priority:** Low\n**Effort:** Small\n**Type:** Feature\n**Tags:**\n\n## Overview\n\nText.\n\n## Linked Tasks\n\n- [ ] [TASK-missing](./TASK-missing.md)\n",
      );
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      expect(linkageResult!.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("passes when Linked Tasks reference exists", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-real.md" });
      writeFileSync(
        join(fx.epicsDir, "epic-good.md"),
        "# EPIC: Good\n\n**Status:** 📋 Planned\n**Priority:** Low\n**Effort:** Small\n**Type:** Feature\n**Tags:**\n\n## Overview\n\nText.\n\n## Linked Tasks\n\n- [ ] [TASK-real](./TASK-real.md)\n",
      );
      // The link resolves against epicsDir + target, not ticketsDir
      // So we need the file in epicsDir too, or use relative path to tickets/
      // Actually, resolveTarget checks join(epicsDir, target) which would be epicsDir/TASK-real.md
      // Let's create it there
      writeFileSync(join(fx.epicsDir, "TASK-real.md"), "# Real\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["linkage"],
        runSync: () => 0,
      });
      const linkageResult = result.results.find((r) => r.gate === "linkage");
      expect(linkageResult!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── all gates ───────────────────────────────────────────────────

describe("validate / all gates", () => {
  test("runs all gates when 'all' specified", () => {
    const fx = makeFixture();
    try {
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["all"],
        runSync: () => 0,
      });
      expect(result.results).toHaveLength(ALL_GATES.length);
    } finally {
      fx.cleanup();
    }
  });

  test("aggregates issue count correctly", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "bad-name.md" }); // fails naming
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
      });
      expect(result.pass).toBe(false);
      expect(result.issueCount).toBeGreaterThan(0);
    } finally {
      fx.cleanup();
    }
  });
});

// ── --fix mode ──────────────────────────────────────────────────

describe("validate / --fix mode", () => {
  test("FIXABLE_GATES contains fixable gates", () => {
    expect(FIXABLE_GATES).toContain("backlog");
    expect(FIXABLE_GATES).toContain("tickets");
    expect(FIXABLE_GATES).toContain("code-map");
    expect(FIXABLE_GATES).toContain("epics-doc");
    expect(FIXABLE_GATES).toContain("status-vocab");
    expect(FIXABLE_GATES).not.toContain("format");
    expect(FIXABLE_GATES).not.toContain("linkage");
    expect(FIXABLE_GATES).not.toContain("links");
    expect(FIXABLE_GATES).not.toContain("spdx");
    expect(FIXABLE_GATES).not.toContain("naming");
  });

  test("fixes backlog orphans when fix=true", () => {
    const fx = makeFixture();
    try {
      // priority.md has no file map entry for orphan.md
      writeFileSync(
        join(fx.backlogDir, "priority.md"),
        "## File map\n\n| [tier](./tier.md) | desc |\n",
      );
      writeFileSync(join(fx.backlogDir, "tier.md"), "# Tier\n");
      writeFileSync(join(fx.backlogDir, "orphan.md"), "# Orphan\n");

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: ["priority.md"],
        gates: ["backlog"],
        runSync: () => 0,
        fix: true,
      });

      const backlogResult = result.results.find((r) => r.gate === "backlog");
      expect(backlogResult!.fixes).toBeDefined();
      expect(backlogResult!.fixes!.length).toBeGreaterThan(0);
      expect(backlogResult!.pass).toBe(true); // re-checked after fix
      expect(result.fixedCount).toBeGreaterThan(0);
    } finally {
      fx.cleanup();
    }
  });

  test("regenerates stale code-map.json when fix=true", () => {
    const fx = makeFixture();
    try {
      // Write a stale map
      writeFileSync(fx.codeMapPath, JSON.stringify({ "src/stale.ts": [] }, null, 2));

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["code-map"],
        runSync: () => 0,
        fix: true,
      });

      const cmResult = result.results.find((r) => r.gate === "code-map");
      expect(cmResult!.fixes).toBeDefined();
      expect(cmResult!.pass).toBe(true); // re-checked after fix
    } finally {
      fx.cleanup();
    }
  });

  test("regenerates stale epics-index.md when fix=true", () => {
    const fx = makeFixture();
    try {
      writeEpic({ fx: fx, name: "epic-auth.md" });
      writeFileSync(fx.epicsIndexPath, "# Stale content\n");

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["epics-doc"],
        runSync: () => 0,
        fix: true,
      });

      const edResult = result.results.find((r) => r.gate === "epics-doc");
      expect(edResult!.fixes).toBeDefined();
      expect(edResult!.pass).toBe(true); // re-checked after fix
    } finally {
      fx.cleanup();
    }
  });

  test("calls runSync with fix=true for tickets gate", () => {
    const fx = makeFixture();
    try {
      let fixWasCalled = false;
      const mockSync = (
        _root: string,
        opts: { fix: boolean; verbose: boolean; ticketsPath: string; },
      ): number => {
        if (opts.fix) fixWasCalled = true;
        return opts.fix ? 0 : 1; // fail check, succeed fix
      };

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["tickets"],
        runSync: mockSync,
        fix: true,
      });

      const ticketsResult = result.results.find((r) => r.gate === "tickets");
      expect(fixWasCalled).toBe(true);
      expect(ticketsResult!.fixes).toBeDefined();
      expect(ticketsResult!.pass).toBe(true); // trust the fix
    } finally {
      fx.cleanup();
    }
  });

  test("does not fix when fix=false (default)", () => {
    const fx = makeFixture();
    try {
      writeFileSync(fx.codeMapPath, JSON.stringify({ "src/stale.ts": [] }, null, 2));

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["code-map"],
        runSync: () => 0,
        // fix not set — defaults to undefined
      });

      const cmResult = result.results.find((r) => r.gate === "code-map");
      expect(cmResult!.fixes).toBeUndefined();
      expect(cmResult!.pass).toBe(false);
      expect(result.fixedCount).toBe(0);
    } finally {
      fx.cleanup();
    }
  });

  test("does not apply fixes to non-fixable gates", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "bad-name.md" }); // fails naming

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["naming"],
        runSync: () => 0,
        fix: true,
      });

      const namingResult = result.results.find((r) => r.gate === "naming");
      expect(namingResult!.fixes).toBeUndefined();
      expect(namingResult!.pass).toBe(false);
      expect(result.fixedCount).toBe(0);
    } finally {
      fx.cleanup();
    }
  });

  test("reports fixedCount across multiple fixable gates", () => {
    const fx = makeFixture();
    try {
      // Make both backlog and code-map fail
      writeFileSync(
        join(fx.backlogDir, "priority.md"),
        "## File map\n\n| [tier](./tier.md) | desc |\n",
      );
      writeFileSync(join(fx.backlogDir, "tier.md"), "# Tier\n");
      writeFileSync(join(fx.backlogDir, "orphan.md"), "# Orphan\n");
      writeFileSync(fx.codeMapPath, JSON.stringify({ "src/stale.ts": [] }, null, 2));

      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: ["priority.md"],
        gates: ["backlog", "code-map"],
        runSync: () => 0,
        fix: true,
      });

      expect(result.fixedCount).toBeGreaterThanOrEqual(2);
    } finally {
      fx.cleanup();
    }
  });
});

// ── resolveFromRoot / absolute-path respect ─────────────────────

describe("resolveFromRoot", () => {
  test("joins relative configured paths onto the root", () => {
    expect(resolveFromRoot("/repo", ".plan")).toBe("/repo/.plan");
    expect(resolveFromRoot("/repo", ".plan/tickets")).toBe("/repo/.plan/tickets");
  });

  test("respects absolute configured paths instead of doubling them", () => {
    // Documents the historic bug: join() concatenates an absolute path onto
    // the root (worktree doubling), so the isAbsolute check must come first.
    expect(join("/repo", "/home/x/.plan")).toBe("/repo/home/x/.plan");
    expect(resolveFromRoot("/repo", "/home/x/.plan")).toBe("/home/x/.plan");
  });
});

// ── worktree smoke: absolute configured planDir from a worktree root ──

describe("validate / worktree path resolution", () => {
  test("absolute tickets dir outside the worktree resolves without doubling", () => {
    // Simulates the ticket evidence: `giwt plan validate` run inside
    // tree/<branch> with an absolute tickets path configured — the plan
    // files live in the main checkout, not under the worktree root.
    const wtRoot = mkdtempSync(join(scratchRoot(), "giwt-wt-"));
    const mainRoot = mkdtempSync(join(scratchRoot(), "giwt-main-"));
    const planDir = join(mainRoot, ".plan");
    const ticketsDir = join(planDir, "tickets");
    const epicsDir = join(planDir, "epics");
    const backlogDir = join(planDir, "backlog");
    mkdirSync(ticketsDir, { recursive: true });
    mkdirSync(epicsDir, { recursive: true });
    mkdirSync(backlogDir, { recursive: true });
    writeFileSync(
      join(ticketsDir, "TASK-good.md"),
      "# TASK-good.md\n\n**Status:** open\n**Priority:** high\n**Effort:** S\n**Summary:** x\n**Context:** y\n**Acceptance Criteria:** z\n",
    );
    try {
      const result = runValidate({
        projectRoot: wtRoot,
        worktreeRoot: wtRoot,
        ticketsDir: resolveFromRoot(wtRoot, ticketsDir),
        epicsDir: resolveFromRoot(wtRoot, epicsDir),
        backlogDir: resolveFromRoot(wtRoot, backlogDir),
        planDir: resolveFromRoot(wtRoot, planDir),
        srcDir: "src",
        codeMapPath: join(resolveFromRoot(wtRoot, planDir), "code-map.json"),
        epicsIndexPath: join(resolveFromRoot(wtRoot, planDir), "epics-index.md"),
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const format = result.results[0]!;
      expect(format.gate).toBe("format");
      expect(format.pass).toBe(true);
      expect(format.findings.filter((f) => f.level === "error")).toEqual([]);
      // The path join() used to fabricate must not appear in any finding.
      expect(format.findings.some((f) => f.message.includes(join(wtRoot, mainRoot)))).toBe(
        false,
      );
    } finally {
      rmSync(wtRoot, { recursive: true, force: true });
      rmSync(mainRoot, { recursive: true, force: true });
    }
  });
});

// ── bounded default output ──────────────────────────────────────

describe("renderValidateSummary / bounded default output", () => {
  test("per-gate counts, capped findings, and hidden remainder pointer", () => {
    const fx = makeFixture();
    try {
      // 30 tickets each missing 5 of the 6 required sections → 150 findings.
      for (let i = 0; i < 30; i++) {
        writeTicket({ fx: fx, name: `TASK-bad${i}.md`, sections: ["Status"] });
      }
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const lines = renderValidateSummary(result);

      const gateLine = lines.find((l) => l.includes("format"));
      expect(gateLine).toBeDefined();
      expect(gateLine).toContain("FAIL (150 error(s)");

      const findingLines = lines.filter((l) => l.includes("missing required section"));
      expect(findingLines).toHaveLength(MAX_LISTED_FINDINGS);

      const formatFindings = result.results.find((r) => r.gate === "format")!.findings;
      expect(formatFindings.filter((f) => f.level === "error")).toHaveLength(150);
      const moreLine = lines.find((l) => l.includes("more"));
      expect(moreLine).toContain(`… and ${formatFindings.length - MAX_LISTED_FINDINGS} more`);
      expect(moreLine).toContain("--json");
    } finally {
      fx.cleanup();
    }
  });

  test("passing gate reports OK with only warn-level findings", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-good.md" });
      writeEpic({ fx: fx, name: "epic-good.md" });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      const lines = renderValidateSummary(result);
      expect(lines[0]).toContain("✓");
      expect(lines[0]).toContain("OK");
      expect(lines[0]).not.toContain("FAIL");
      // Warn-only corpus gates (title drift + caveats coverage) always add
      // findings, even on a green gate — the metric line pins the shape.
      expect(lines.some((l) => l.includes("caveats coverage:"))).toBe(true);
      expect(lines.filter((l) => l.includes("✗"))).toHaveLength(0);
    } finally {
      fx.cleanup();
    }
  });
});

// ── --fix reports unfixed gates ─────────────────────────────────

describe("validate / --fix reports unfixed gates", () => {
  test("lists failing non-fixable gates with a manual next step", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-bad.md", sections: ["Status"] }); // format errors
      writeTicket({ fx: fx, name: "bad-name.md" }); // naming error
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format", "naming"],
        runSync: () => 0,
        fix: true,
      });
      expect(result.unfixableGates).toEqual(["format", "naming"]);

      const lines = renderUnfixableGates(result.unfixableGates!);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("--fix cannot auto-fix 'format'");
      expect(lines[0]).toContain("**Section:**");
      expect(lines[1]).toContain("--fix cannot auto-fix 'naming'");
      expect(lines[1]).toContain("rename");

      // The bounded summary surfaces the unfixable-gate lines too.
      const summary = renderValidateSummary(result);
      expect(summary.some((l) => l.includes("cannot auto-fix 'format'"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("does not list fixable gates that --fix repaired", () => {
    const fx = makeFixture();
    try {
      writeFileSync(
        join(fx.backlogDir, "priority.md"),
        "## File map\n\n| [tier](./tier.md) | desc |\n",
      );
      writeFileSync(join(fx.backlogDir, "tier.md"), "# Tier\n");
      writeFileSync(join(fx.backlogDir, "orphan.md"), "# Orphan\n");
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: ["priority.md"],
        gates: ["backlog"],
        runSync: () => 0,
        fix: true,
      });
      expect(result.fixedCount).toBeGreaterThan(0);
      expect(result.unfixableGates).toBeUndefined();
      const summary = renderValidateSummary(result);
      expect(summary.some((l) => l.includes("cannot auto-fix"))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("omits unfixableGates when --fix is not set", () => {
    const fx = makeFixture();
    try {
      writeTicket({ fx: fx, name: "TASK-bad.md", sections: ["Status"] });
      const result = runValidate({
        projectRoot: fx.root,
        worktreeRoot: fx.root,
        ticketsDir: fx.ticketsDir,
        epicsDir: fx.epicsDir,
        backlogDir: fx.backlogDir,
        planDir: fx.planDir,
        srcDir: "src",
        codeMapPath: fx.codeMapPath,
        epicsIndexPath: fx.epicsIndexPath,
        mapSources: [],
        linkScanDirs: [],
        backlogIndexFiles: [],
        gates: ["format"],
        runSync: () => 0,
      });
      expect(result.pass).toBe(false);
      expect(result.unfixableGates).toBeUndefined();
    } finally {
      fx.cleanup();
    }
  });
});

// ── status-vocab gate ───────────────────────────────────────────

describe("validate / status-vocab gate", () => {
  /** Options for a status-vocab-only run against the calling test's fixture. */
  function statusOpts(
    fx: Fixture,
    extra: { fix?: boolean; statusAliases?: Record<string, string>; } = {},
  ) {
    return {
      projectRoot: fx.root,
      worktreeRoot: fx.root,
      ticketsDir: fx.ticketsDir,
      epicsDir: fx.epicsDir,
      backlogDir: fx.backlogDir,
      planDir: fx.planDir,
      srcDir: "src",
      codeMapPath: fx.codeMapPath,
      epicsIndexPath: fx.epicsIndexPath,
      mapSources: [],
      linkScanDirs: [],
      backlogIndexFiles: [],
      gates: ["status-vocab"] as GateName[],
      runSync: () => 0,
      ...(extra.fix ? { fix: true } : {}),
      ...(extra.statusAliases ? { statusAliases: extra.statusAliases } : {}),
    };
  }

  /** Each test owns a private mkdtemp fixture; files live only in its ticketsDir. */
  interface WriteStatusTicketOpts {
    fx: Fixture;
    name: string;
    statusLines: string[];
  }
  function writeStatusTicket({ fx, name, statusLines }: WriteStatusTicketOpts): void {
    writeFileSync(join(fx.ticketsDir, name), `# ${name}\n\n${statusLines.join("\n")}\n`);
  }

  function vocabGate(result: ReturnType<typeof runValidate>) {
    const gate = result.results.find((r) => r.gate === "status-vocab");
    expect(gate).toBeDefined();
    return gate!;
  }

  test("fails on alias and unresolvable status values", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({
        fx: fx,
        name: "TASK-alias.md",
        statusLines: ["**Status:** in-progress"],
      });
      writeStatusTicket({ fx: fx, name: "TASK-weird.md", statusLines: ["**Status:** On Hold"] });
      const result = runValidate(statusOpts(fx));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(false);
      expect([...gate.findings.map((f) => f.message)].sort()).toEqual([
        "TASK-alias.md: status \"in-progress\" is not in the vocabulary (Not Started, In Progress, Blocked, Done, Wontfix, Postponed)",
        "TASK-weird.md: status \"On Hold\" is not in the vocabulary (Not Started, In Progress, Blocked, Done, Wontfix, Postponed)",
      ]);
    } finally {
      fx.cleanup();
    }
  });

  test("passes on canonical values and duplicate-of markers", () => {
    const fx = makeFixture();
    try {
      STATUS_ENUM.forEach((s, i) =>
        writeStatusTicket({
          fx: fx,
          name: `TASK-canonical-${i}.md`,
          statusLines: [`**Status:** ${s}`],
        })
      );
      // Colon outside the bold — the reconciliation stub convention.
      writeStatusTicket({
        fx: fx,
        name: "TASK-dup.md",
        statusLines: ["**Status**: duplicate-of-abc1234"],
      });
      // Zero Status lines passes vacuously.
      writeFileSync(join(fx.ticketsDir, "TASK-nostatus.md"), "# TASK-nostatus.md\n\nProse only.\n");
      const result = runValidate(statusOpts(fx));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(true);
      expect(gate.findings).toHaveLength(0);
    } finally {
      fx.cleanup();
    }
  });

  test("--fix rewrites aliases in place and re-checks green; a second --fix is a no-op", () => {
    const fx = makeFixture();
    try {
      const cases: Array<[string, string, string]> = [
        ["TASK-a.md", "**Status:** in-progress", "**Status:** In Progress"],
        ["TASK-b.md", "**Status:** in progress", "**Status:** In Progress"],
        ["TASK-c.md", "**Status:** open", "**Status:** Not Started"],
        ["TASK-d.md", "**Status:** closed", "**Status:** Done"],
        ["TASK-e.md", "**Status:** ⬜ Not Started", "**Status:** Not Started"],
        ["TASK-f.md", "**Status:** cancelled", "**Status:** Wontfix"],
        ["TASK-g.md", "**Status:** dropped", "**Status:** Wontfix"],
      ];
      for (const [name, before] of cases) {
        writeStatusTicket({ fx: fx, name: name, statusLines: [before] });
      }

      const result = runValidate(statusOpts(fx, { fix: true }));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(true);
      expect(gate.findings).toHaveLength(0); // re-check cleared the findings
      expect(result.fixedCount).toBe(cases.length);
      expect(gate.fixes).toContain("TASK-e.md: \"⬜ Not Started\" → \"Not Started\"");
      for (const [name, , after] of cases) {
        expect(readFileSync(join(fx.ticketsDir, name), "utf8")).toBe(
          `# ${name}\n\n${after}\n`,
        );
      }

      // Already-canonical files: nothing to do, nothing changes.
      const second = runValidate(statusOpts(fx, { fix: true }));
      expect(second.pass).toBe(true);
      expect(second.fixedCount).toBe(0);
      for (const [name, , after] of cases) {
        expect(readFileSync(join(fx.ticketsDir, name), "utf8")).toBe(
          `# ${name}\n\n${after}\n`,
        );
      }
    } finally {
      fx.cleanup();
    }
  });

  test("leaves unresolvable values untouched and reports the gate as unfixable", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({ fx: fx, name: "TASK-hold.md", statusLines: ["**Status:** On Hold"] });
      const original = readFileSync(join(fx.ticketsDir, "TASK-hold.md"), "utf8");
      const result = runValidate(statusOpts(fx, { fix: true }));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(false);
      expect(gate.fixes).toBeUndefined();
      expect(result.unfixableGates).toContain("status-vocab");
      expect(readFileSync(join(fx.ticketsDir, "TASK-hold.md"), "utf8")).toBe(original);
    } finally {
      fx.cleanup();
    }
  });

  test("statusAliases extends the defaults", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({ fx: fx, name: "TASK-hold.md", statusLines: ["**Status:** on hold"] });
      // Without the alias the value is unresolvable.
      expect(vocabGate(runValidate(statusOpts(fx))).pass).toBe(false);
      // [status.aliases] "on hold" = "Blocked" makes it fixable → canonical.
      const result = runValidate(statusOpts(fx, {
        fix: true,
        statusAliases: { "on hold": "Blocked" },
      }));
      expect(result.pass).toBe(true);
      expect(readFileSync(join(fx.ticketsDir, "TASK-hold.md"), "utf8")).toBe(
        "# TASK-hold.md\n\n**Status:** Blocked\n",
      );
    } finally {
      fx.cleanup();
    }
  });

  test("multi-status file: fixes the fixable line, still fails naming the invalid one", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({
        fx: fx,
        name: "TASK-multi.md",
        statusLines: [
          "**Status:** in-progress",
          "**Status:** On Hold",
        ],
      });
      const result = runValidate(statusOpts(fx, { fix: true }));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(false);
      expect(gate.fixes).toEqual(["TASK-multi.md: \"in-progress\" → \"In Progress\""]);
      expect(readFileSync(join(fx.ticketsDir, "TASK-multi.md"), "utf8")).toBe(
        "# TASK-multi.md\n\n**Status:** In Progress\n**Status:** On Hold\n",
      );
      const msgs = gate.findings.map((f) => f.message);
      expect(msgs.some((m) => m.includes("\"On Hold\""))).toBe(true);
      expect(msgs.some((m) => m.includes("in-progress"))).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("fenced code-block status lines are documentation, not metadata", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({
        fx: fx,
        name: "TASK-fenced.md",
        statusLines: [
          "**Status:** Not Started",
          "```md",
          "**Status:** Not Started → closed (duplicate)",
          "**Status**: duplicate-of-epic-llm-queue",
          "```",
        ],
      });
      // The real header line passes; the fenced legacy lines (one of them
      // unresolvable freeform) must not be flagged or rewritten.
      const checkOnly = runValidate(statusOpts(fx, {}));
      expect(vocabGate(checkOnly).pass).toBe(true);
      expect(vocabGate(checkOnly).findings).toEqual([]);

      const withFix = runValidate(statusOpts(fx, { fix: true }));
      expect(vocabGate(withFix).fixes ?? []).toEqual([]);
      expect(readFileSync(join(fx.ticketsDir, "TASK-fenced.md"), "utf8")).toBe(
        "# TASK-fenced.md\n\n**Status:** Not Started\n```md\n"
          + "**Status:** Not Started → closed (duplicate)\n"
          + "**Status**: duplicate-of-epic-llm-queue\n```\n",
      );
    } finally {
      fx.cleanup();
    }
  });

  test("annotated canonical statuses keep their annotation when fixed", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({
        fx: fx,
        name: "TASK-annotated.md",
        statusLines: [
          "**Status:** ✅ Done (landed on master: stream_tail + bounded tails)",
        ],
      });
      const result = runValidate(statusOpts(fx, { fix: true }));
      const gate = vocabGate(result);
      expect(gate.pass).toBe(true);
      expect(gate.fixes).toEqual([
        "TASK-annotated.md: \"✅ Done (landed on master: stream_tail + bounded tails)\" → "
        + "\"Done (landed on master: stream_tail + bounded tails)\"",
      ]);
      // Already-annotated canonical form is valid as-is on re-run.
      expect(vocabGate(runValidate(statusOpts(fx, {}))).pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("annotation tolerance resolves nested parens; unbalanced junk stays invalid", () => {
    // Nested parens in the trailing annotation resolve; core still classified.
    expect(resolveStatus("done (outer (nested))", {})).toEqual({
      value: "Done (outer (nested))",
      action: "fixable",
    });
    expect(resolveStatus("Done (fix finalize: process.exit(0) guard)", {}))
      .toEqual({
        value: "Done (fix finalize: process.exit(0) guard)",
        action: "valid",
      });
    // Single-level annotation unchanged.
    expect(resolveStatus("✅ Done (landed on master: x)", {})).toEqual({
      value: "Done (landed on master: x)",
      action: "fixable",
    });
    // Built-in parenthetical alias key unchanged.
    expect(resolveStatus("open (planning)", {})).toEqual({
      value: "Not Started",
      action: "fixable",
    });
    // Unbalanced trailing parens are not annotations.
    expect(resolveStatus("done (unclosed", {})).toEqual({
      value: "done (unclosed",
      action: "invalid",
    });
    expect(resolveStatus("done ((unbalanced)", {})).toEqual({
      value: "done ((unbalanced)",
      action: "invalid",
    });
  });

  test("decorated canonical status is fixable and --fix drops the stray bold", () => {
    const fx = makeFixture();
    try {
      writeStatusTicket({
        fx: fx,
        name: "TASK-decorated.md",
        statusLines: ["**Status:** **In Progress**"],
      });
      const before = vocabGate(runValidate(statusOpts(fx)));
      expect(before.pass).toBe(false);
      expect(before.findings.map((f) => f.message)).toEqual([
        "TASK-decorated.md: status \"**In Progress\" is not in the vocabulary "
        + "(Not Started, In Progress, Blocked, Done, Wontfix, Postponed)",
      ]);

      const fixed = runValidate(statusOpts(fx, { fix: true }));
      expect(vocabGate(fixed).pass).toBe(true);
      expect(fixed.fixedCount).toBe(1);
      expect(readFileSync(join(fx.ticketsDir, "TASK-decorated.md"), "utf8")).toBe(
        "# TASK-decorated.md\n\n**Status:** In Progress\n",
      );

      // Re-check green and a second --fix is a no-op.
      expect(vocabGate(runValidate(statusOpts(fx, {}))).pass).toBe(true);
      expect(runValidate(statusOpts(fx, { fix: true })).fixedCount).toBe(0);
    } finally {
      fx.cleanup();
    }
  });
});

// ── diffBase scoping ────────────────────────────────────────────
// TASK-plan-validate-scope-ticket-format-link-gates-to-the-diff-bas:
// per-file gates must ignore foreign tickets that a concurrently-active
// session committed to master, even after the branch merged master in.

describe("validate / diffBase scoping", () => {
  const VALID = (name: string) =>
    `# TASK-${name}\n\n**Status:** In Progress\n**Priority:** high\n**Effort:** small\n**Summary:** s\n**Context:** c\n**Acceptance Criteria:** a\n`;
  /** Missing required sections + out-of-vocab status (+ optional dangling epic ref). */
  const BROKEN = (name: string, epic?: string) =>
    `# TASK-${name}\n\n**Status:** bogus-value\n${epic ? `**Epic:** ${epic}\n` : ""}`;

  function git(dir: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd: dir, env: isolatedGitEnv(), encoding: "utf8" });
  }

  interface MergedFixture extends Fixture {
    diffBase: string;
  }

  /** Repo history mirroring the finalize hazard: a foreign session commits a
   *  malformed ticket to master after the branch forked; the branch merges
   *  master in (as finalize's rebase step would) so the foreign file IS on
   *  disk — diff-scoped gates must still ignore it. */
  function makeMergedFixture(): MergedFixture {
    const fx = makeFixture();
    const g = (...args: string[]) => git(fx.root, ...args);
    g("init", "-q", "-b", "master");
    g("config", "user.email", "giwt-test@example.com");
    g("config", "user.name", "giwt test");
    g("config", "commit.gpgsign", "false");
    // This machine's global gitignore is `.*/` — without the override the
    // fixture's .plan tree is invisible to `git add`/`ls-files`.
    g("config", "core.excludesFile", "");
    writeFileSync(join(fx.ticketsDir, "TASK-good.md"), VALID("good"));
    g("add", "-A");
    g("commit", "-q", "-m", "base");
    // Branch forks here; the foreign session keeps committing to master.
    g("branch", "wt");
    writeFileSync(join(fx.ticketsDir, "TASK-foreign.md"), BROKEN("foreign", "epic-ghost.md"));
    // A lowercase case-collision twin, for the global naming gate.
    writeFileSync(join(fx.ticketsDir, "task-foreign.md"), VALID("collision"));
    g("add", "-A");
    g("commit", "-q", "-m", "foreign tickets");
    // Branch work: a malformed own ticket (in-diff → must still fail), then
    // merge master in (as finalize's rebase step would) so the foreign file
    // IS physically on disk in the branch checkout.
    g("checkout", "-q", "wt");
    writeFileSync(join(fx.ticketsDir, "TASK-own-bad.md"), BROKEN("own-bad"));
    g("add", "-A");
    g("commit", "-q", "-m", "own work");
    g("merge", "-q", "--no-edit", "master");
    // Mirrors resolveDiffBase: after the merge HEAD contains the master tip,
    // so diff(base, HEAD) contains only the branch's own changes.
    return { ...fx, diffBase: g("merge-base", "HEAD", "master").trim() };
  }

  interface ScopeOpts {
    fx: MergedFixture;
    gates: GateName[];
    diffBase?: string;
  }
  function scopeOpts({ fx, gates, diffBase }: ScopeOpts) {
    return {
      projectRoot: fx.root,
      worktreeRoot: fx.root,
      ticketsDir: fx.ticketsDir,
      epicsDir: fx.epicsDir,
      backlogDir: fx.backlogDir,
      planDir: fx.planDir,
      srcDir: "src",
      codeMapPath: fx.codeMapPath,
      epicsIndexPath: fx.epicsIndexPath,
      mapSources: [],
      linkScanDirs: [],
      backlogIndexFiles: [],
      gates,
      runSync: () => 0,
      ...(diffBase !== undefined ? { diffBase } : {}),
    };
  }

  function messages(result: { results: Array<{ findings: Array<{ message: string; }>; }>; }) {
    return result.results.flatMap((r) => r.findings.map((f) => f.message));
  }

  test("foreign ticket findings are excluded when diffBase is set", () => {
    const fx = makeMergedFixture();
    try {
      const result = runValidate(
        scopeOpts({ fx: fx, gates: ["format", "linkage", "status-vocab"], diffBase: fx.diffBase }),
      );
      const msgs = messages(result);
      expect(msgs.some((m) => m.includes("TASK-foreign.md"))).toBe(false);
      // The branch's own malformed ticket must still fail the gates.
      expect(msgs.some((m) => m.includes("TASK-own-bad.md"))).toBe(true);
      expect(result.pass).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  test("without diffBase the full directory is scanned (historic behavior)", () => {
    const fx = makeMergedFixture();
    try {
      const msgs = messages(
        runValidate(scopeOpts({ fx: fx, gates: ["format", "linkage", "status-vocab"] })),
      );
      expect(msgs.some((m) => m.includes("TASK-foreign.md"))).toBe(true);
      expect(msgs.some((m) => m.includes("TASK-own-bad.md"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("untracked malformed ticket is still validated under scoping", () => {
    const fx = makeMergedFixture();
    try {
      // `git diff` alone cannot see a fresh not-yet-committed ticket; the
      // untracked union must keep it visible to the scoped gates.
      writeFileSync(join(fx.ticketsDir, "TASK-untracked.md"), BROKEN("untracked"));
      const msgs = messages(
        runValidate(
          scopeOpts({ fx: fx, gates: ["format", "status-vocab"], diffBase: fx.diffBase }),
        ),
      );
      expect(msgs.some((m) => m.includes("TASK-untracked.md"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("naming gate stays global under scoping (cross-file collisions)", () => {
    const fx = makeMergedFixture();
    try {
      const msgs = messages(
        runValidate(scopeOpts({ fx: fx, gates: ["naming"], diffBase: fx.diffBase })),
      );
      expect(msgs.some((m) => m.includes("case-insensitive filename collision"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

// ── caveats gate ────────────────────────────────────────────────
// FEAT-ticket-template-requires-possible-caveats-…: a required
// **Caveats:** on FEAT/TASK/BUG tickets, enforced on the diff scope only
// (new/changed files under --diff-base) so legacy tickets stay green.

describe("validate / caveats gate", () => {
  const WITHOUT_CAVEATS = (name: string, type = "FEAT") =>
    `# ${type}-${name}\n\n**Status:** Not Started\n**Priority:** high\n**Effort:** Small\n**Summary:** s\n**Context:** c\n**Acceptance Criteria:** a\n`;
  interface WithCaveatsOpts {
    name: string;
    type?: string;
    caveats?: string;
  }
  const WITH_CAVEATS = ({ name, type = "FEAT", caveats = "TOCTOU, rollback" }: WithCaveatsOpts) =>
    `${WITHOUT_CAVEATS(name, type)}**Caveats:** ${caveats}\n`;

  function git(dir: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd: dir, env: isolatedGitEnv(), encoding: "utf8" });
  }

  /** Fixture with a committed legacy ticket (no Caveats) as the diff base. */
  function makeCaveatsFixture(): Fixture & { diffBase: string; } {
    const fx = makeFixture();
    const g = (...args: string[]) => git(fx.root, ...args);
    g("init", "-q", "-b", "master");
    g("config", "user.email", "giwt-test@example.com");
    g("config", "user.name", "giwt test");
    g("config", "commit.gpgsign", "false");
    g("config", "core.excludesFile", "");
    writeFileSync(join(fx.ticketsDir, "FEAT-legacy.md"), WITHOUT_CAVEATS("legacy"));
    g("add", "-A");
    g("commit", "-q", "-m", "legacy");
    return { ...fx, diffBase: "HEAD" };
  }

  interface CaveatsScopeOpts {
    fx: Fixture & { diffBase: string; };
    gates: GateName[];
    diffBase?: string;
  }
  function scopeOpts({ fx, gates, diffBase }: CaveatsScopeOpts) {
    return {
      projectRoot: fx.root,
      worktreeRoot: fx.root,
      ticketsDir: fx.ticketsDir,
      epicsDir: fx.epicsDir,
      backlogDir: fx.backlogDir,
      planDir: fx.planDir,
      srcDir: "src",
      codeMapPath: fx.codeMapPath,
      epicsIndexPath: fx.epicsIndexPath,
      mapSources: [],
      linkScanDirs: [],
      backlogIndexFiles: [],
      gates,
      runSync: () => 0,
      ...(diffBase !== undefined ? { diffBase } : {}),
    };
  }

  function messages(result: { results: Array<{ findings: Array<{ message: string; }>; }>; }) {
    return result.results.flatMap((r) => r.findings.map((f) => f.message));
  }

  test("new diff-scoped ticket without **Caveats:** fails the format gate", () => {
    const fx = makeCaveatsFixture();
    try {
      writeFileSync(join(fx.ticketsDir, "FEAT-new.md"), WITHOUT_CAVEATS("new"));
      const result = runValidate(scopeOpts({ fx: fx, gates: ["format"], diffBase: fx.diffBase }));
      const formatResult = result.results.find((r) => r.gate === "format");
      expect(formatResult!.pass).toBe(false);
      expect(messages(result).some((m) => m.includes("FEAT-new.md: **Caveats:**"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("empty **Caveats:** value fails the same way", () => {
    const fx = makeCaveatsFixture();
    try {
      writeFileSync(
        join(fx.ticketsDir, "TASK-blank.md"),
        WITH_CAVEATS({ name: "blank", type: "TASK", caveats: "" }),
      );
      const msgs = messages(
        runValidate(scopeOpts({ fx: fx, gates: ["format"], diffBase: fx.diffBase })),
      );
      expect(msgs.some((m) => m.includes("TASK-blank.md: **Caveats:**"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("a filled **Caveats:** passes and the legacy committed ticket stays green", () => {
    const fx = makeCaveatsFixture();
    try {
      writeFileSync(join(fx.ticketsDir, "FEAT-filled.md"), WITH_CAVEATS({ name: "filled" }));
      const result = runValidate(scopeOpts({ fx: fx, gates: ["format"], diffBase: fx.diffBase }));
      const msgs = messages(result);
      expect(result.results.find((r) => r.gate === "format")!.pass).toBe(true);
      expect(msgs.some((m) => m.includes("FEAT-legacy.md"))).toBe(false);
      expect(msgs.some((m) => m.includes("**Caveats:**") && !m.includes("caveats coverage:"))).toBe(
        false,
      );
    } finally {
      fx.cleanup();
    }
  });

  test("a full scan (no diff base) never enforces Caveats on legacy files", () => {
    const fx = makeCaveatsFixture();
    try {
      const result = runValidate(scopeOpts({ fx: fx, gates: ["format"] }));
      const msgs = messages(result);
      expect(msgs.some((m) => m.includes("**Caveats:**") && !m.includes("caveats coverage:"))).toBe(
        false,
      );
      expect(result.results.find((r) => r.gate === "format")!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  test("non-FEAT/TASK/BUG tickets are exempt in scope", () => {
    const fx = makeCaveatsFixture();
    try {
      writeFileSync(join(fx.ticketsDir, "FIX-exempt.md"), WITHOUT_CAVEATS("exempt", "FIX"));
      writeFileSync(join(fx.ticketsDir, "IMPROVE-also.md"), WITHOUT_CAVEATS("also", "IMPROVE"));
      const result = runValidate(scopeOpts({ fx: fx, gates: ["format"], diffBase: fx.diffBase }));
      expect(result.results.find((r) => r.gate === "format")!.pass).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});
