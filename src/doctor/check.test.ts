// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Tests for doctor health checks (`check.ts`).
 *
 * Coverage:
 *   - Parsers against live-verified tool output shapes
 *   - applicableChecks on fixture repos
 *   - runDoctorChecks end-to-end with stubbed spawning
 *   - checkExitCode error/warning semantics
 *   - runTodo on a real fixture tree
 *   - runScratchpad findings/notes/skip semantics + largestDirs
 */

import { describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { RunRecorder } from "../utils/runlog.ts";
import { scratchRoot } from "../utils/scratch-tmp";
import {
  DEFAULT_SCRATCH_CONFIG,
  DEFAULT_SCRATCHPAD_THRESHOLDS,
  largestDirs,
} from "../utils/scratch.ts";
import {
  applicableChecks,
  CHECK_TIMEOUT_DEFAULT_MS,
  checkExitCode,
  type DoctorCheckReport,
  effectiveJobs,
  parseBiomeOutput,
  parseEslintJson,
  parseJscpdReport,
  parseKnipIssues,
  parseOxlintJson,
  parseTestOutput,
  parseTscOutput,
  runDoctorChecks,
  runScratchpad,
} from "./check.ts";

function makeRepo(): string {
  return mkdtempSync(join(scratchRoot(), "giwt-check-"));
}

interface WriteOpts {
  root: string;
  rel: string;
  content: string;
}

function write({ root, rel, content }: WriteOpts): void {
  const abs = join(root, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

describe("parsers", () => {
  it("parseEslintJson maps severity to error flag", () => {
    const out = parseEslintJson(
      JSON.stringify([
        {
          filePath: "/r/src/a.ts",
          messages: [{ ruleId: "no-debugger", severity: 2, message: "No.", line: 2 }],
        },
      ]),
      "/r",
    );
    expect(out).toEqual([
      { file: "src/a.ts", line: 2, rule: "no-debugger", message: "No.", error: true },
    ]);
    expect(parseEslintJson("", "/r")).toEqual([]);
    expect(() => parseEslintJson("nope", "/r")).toThrow();
  });

  it("parseBiomeOutput maps correctness rules to errors", () => {
    const raw = [
      "src/a.ts:3:7 lint/correctness/noUnusedVariables ━━━━━━━━━━",
      "",
      "  ! Unused variable.",
      "",
      "src/b.ts:1:1 lint/style/useConst ━━━━━━━━━━",
      "",
      "  ! Use const.",
    ].join("\n");
    const out = parseBiomeOutput(raw, "/r");
    expect(out).toHaveLength(2);
    expect(out[0]?.error).toBe(true);
    expect(out[1]?.error).toBe(false);
    expect(out[1]?.message).toBe("Use const.");
  });

  it("parseOxlintJson reads diagnostics with span lines", () => {
    const out = parseOxlintJson(
      JSON.stringify({
        diagnostics: [
          {
            message: "No debugger",
            code: "eslint(no-debugger)",
            severity: "error",
            filename: "/r/bad.ts",
            labels: [{ span: { line: 2, column: 1 } }],
          },
        ],
      }),
      "/r",
    );
    expect(out).toEqual([
      { file: "bad.ts", line: 2, rule: "eslint(no-debugger)", message: "No debugger", error: true },
    ]);
    expect(parseOxlintJson("", "/r")).toEqual([]);
    expect(() => parseOxlintJson("{}", "/r")).toThrow();
  });

  it("parseTscOutput reads file(line,col) error lines", () => {
    const out = parseTscOutput("src/a.ts(3,7): error TS2322: Bad.\nFound 1 error.\n", "/r");
    expect(out).toEqual([{ file: "src/a.ts", line: 3, code: "TS2322", message: "Bad." }]);
  });

  it("parseTestOutput reads bun, jest, pytest, and go failures", () => {
    const raw = [
      "(fail) suite > breaks [0.5ms]",
      "FAIL src/other.test.ts",
      "FAILED test_x.py::test_y - boom",
      "--- FAIL: TestThing (0.00s)",
    ].join("\n");
    expect(parseTestOutput(raw).map((f) => f.name)).toEqual([
      "suite > breaks",
      "src/other.test.ts",
      "test_x.py::test_y - boom",
      "TestThing",
    ]);
    expect(parseTestOutput("0 fail")).toEqual([]);
  });

  it("parseKnipIssues handles the issues array shape", () => {
    const out = parseKnipIssues({
      issues: [{ file: "src/a.ts", exports: [], files: [{ name: "src/a.ts" }] }],
    });
    expect(out).toEqual([{ kind: "file", file: "src/a.ts", name: "src/a.ts" }]);
  });

  it("parseJscpdReport reads duplications", () => {
    const out = parseJscpdReport({
      duplicates: [
        {
          firstFile: { name: "a.ts", startLoc: { line: 1 } },
          secondFile: { name: "b.ts", startLoc: { line: 10 } },
          lines: 6,
        },
      ],
    });
    expect(out).toEqual([{ a: "a.ts", lineA: 1, b: "b.ts", lineB: 10, lines: 6 }]);
    expect(() => parseJscpdReport({})).toThrow();
  });
});

describe("applicableChecks", () => {
  it("detects the full inventory on a configured repo", () => {
    const root = makeRepo();
    try {
      write({ root, rel: "eslint.config.js", content: "export default [];\n" });
      write({ root, rel: "tsconfig.json", content: "{}\n" });
      write({
        root,
        rel: "package.json",
        content: JSON.stringify({ scripts: { test: "bun test" } }),
      });
      write({ root, rel: "knip.json", content: "{}\n" });
      write({ root, rel: ".jscpd.json", content: "{}\n" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      expect(applicableChecks(root)).toEqual([
        "lint",
        "typecheck",
        "tests",
        "knip",
        "jscpd",
        "todo",
        "deps",
        "scratchpad",
        "intercom",
        "placement",
      ]);
    } finally {
      cleanup(root);
    }
  });

  it("returns only scratchpad for an empty dir", () => {
    const root = makeRepo();
    try {
      // scratchpad + intercom are pure FS — applicable to every repo, empty or not.
      expect(applicableChecks(root)).toEqual(["scratchpad", "intercom", "placement"]);
    } finally {
      cleanup(root);
    }
  });
});

describe("runDoctorChecks", () => {
  const stubSpawn = (stdoutByTool: Record<string, string>) => {
    return (cmd: string[], _cwd: string) => {
      const bin = cmd[0] ?? "";
      const key = bin.includes("eslint")
        ? "eslint"
        : bin.includes("oxlint")
        ? "oxlint"
        : bin.includes("biome")
        ? "biome"
        : bin.includes("tsc")
        ? "tsc"
        : bin.includes("knip")
        ? "knip"
        : "tests";
      return { exitCode: 0, stdout: stdoutByTool[key] ?? "", stderr: "" };
    };
  };

  it("maps stubbed tool output to findings", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "eslint.config.js", content: "export default [];\n" });
      write({ root, rel: "tsconfig.json", content: "{}\n" });
      write({
        root,
        rel: "package.json",
        content: JSON.stringify({ scripts: { test: "bun test" } }),
      });
      write({ root, rel: "src/a.ts", content: "// TODO: stub me\n" });
      const report: DoctorCheckReport = await runDoctorChecks(
        root,
        {
          checks: ["lint", "typecheck", "tests", "todo"],
          spawn: stubSpawn({
            eslint: JSON.stringify([
              {
                filePath: join(root, "src", "a.ts"),
                messages: [{ ruleId: "x", severity: 2, message: "Bad.", line: 1 }],
              },
            ]),
            tsc: "src/a.ts(2,3): error TS2322: Bad.\n",
            tests: "(fail) suite > breaks\n",
          }),
        },
        "bun run test",
      );
      expect(report.version).toBe(1);
      expect(report.root).toBe(root);
      const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
      expect(byId["lint"]?.findings).toHaveLength(1);
      expect(byId["lint"]?.findings[0]?.severity).toBe("error");
      expect(byId["typecheck"]?.findings[0]?.rule).toBe("TS2322");
      expect(byId["tests"]?.findings[0]?.message).toBe("suite > breaks");
      expect(byId["todo"]?.findings[0]?.rule).toBe("TODO");
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("skips non-applicable checks and honors the filter", async () => {
    const root = makeRepo();
    try {
      const report = await runDoctorChecks(root, { checks: ["lint", "todo"] });
      const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
      expect(byId["lint"]?.skipped).toBe("not applicable to this project");
      expect(byId["todo"]?.skipped).toBe("not applicable to this project");
      expect(checkExitCode(report)).toBe(0);
    } finally {
      cleanup(root);
    }
  });

  it("warnings alone never fail", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "biome.json", content: "{}\n" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(
        root,
        {
          checks: ["lint"],
          spawn: stubSpawn({
            biome: "src/a.ts:1:1 lint/style/useConst ━━━\n\n  ! Use const.\n",
          }),
        },
      );
      expect(report.checks[0]?.findings[0]?.severity).toBe("warning");
      expect(checkExitCode(report)).toBe(0);
    } finally {
      cleanup(root);
    }
  });

  it("check errors fail the report", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "tsconfig.json", content: "{}\n" });
      const report = await runDoctorChecks(root, {
        checks: ["typecheck"],
        spawn: () => ({ exitCode: 2, stdout: "", stderr: "boom" }),
      });
      expect(report.checks[0]?.ok).toBe(false);
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });
});

describe("effectiveJobs", () => {
  it("leaves ample memory unclamped", () => {
    expect(effectiveJobs({ jobs: 4, availableMemMb: 8192 })).toEqual({ jobs: 4, clamped: false });
  });

  it("does not clamp at the exact boundary", () => {
    expect(effectiveJobs({ jobs: 8, availableMemMb: 8192 })).toEqual({ jobs: 8, clamped: false });
  });

  it("floors to one worker on a starved box", () => {
    expect(effectiveJobs({ jobs: 4, availableMemMb: 10 })).toEqual({ jobs: 1, clamped: true });
  });

  it("honors a perWorkerMb override", () => {
    expect(effectiveJobs({ jobs: 4, availableMemMb: 1500, perWorkerMb: 512 })).toEqual({
      jobs: 2,
      clamped: true,
    });
  });

  it("floors fractional worker budgets", () => {
    expect(effectiveJobs({ jobs: 4, availableMemMb: 2560 })).toEqual({ jobs: 2, clamped: true });
  });
});

describe("runDoctorChecks concurrency", () => {
  const makeApplicableRepo = () => {
    const root = makeRepo();
    write({ root, rel: "eslint.config.js", content: "export default [];\n" });
    write({ root, rel: "tsconfig.json", content: "{}\n" });
    write({
      root,
      rel: "package.json",
      content: JSON.stringify({ scripts: { test: "bun test" } }),
    });
    write({ root, rel: "knip.json", content: "{}\n" });
    write({ root, rel: ".jscpd.json", content: "{}\n" });
    write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
    return root;
  };

  it("bounds in-flight checks at jobs", async () => {
    const root = makeApplicableRepo();
    try {
      const state = { inFlight: 0, max: 0 };
      const report = await runDoctorChecks(root, {
        checks: ["lint", "typecheck", "tests", "knip", "jscpd"],
        jobs: 2,
        spawn: async () => {
          state.inFlight++;
          state.max = Math.max(state.max, state.inFlight);
          await new Promise((r) => setTimeout(r, 10));
          state.inFlight--;
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      expect(report.checks).toHaveLength(5);
      expect(state.max).toBe(2);
    } finally {
      cleanup(root);
    }
  });

  it("defaults to sequential checks (1 concurrent)", async () => {
    const root = makeApplicableRepo();
    try {
      const state = { inFlight: 0, max: 0 };
      await runDoctorChecks(root, {
        checks: ["lint", "typecheck", "tests", "knip", "jscpd"],
        spawn: async () => {
          state.inFlight++;
          state.max = Math.max(state.max, state.inFlight);
          await new Promise((r) => setTimeout(r, 10));
          state.inFlight--;
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      expect(state.max).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("preserves requested check order regardless of completion", async () => {
    const root = makeApplicableRepo();
    try {
      const report = await runDoctorChecks(root, {
        checks: ["lint", "typecheck", "tests", "knip", "jscpd"],
        spawn: async (cmd) => {
          const bin = cmd[0] ?? "";
          const delay = bin.includes("eslint")
            ? 40
            : bin.includes("tsc")
            ? 30
            : bin.includes("knip")
            ? 20
            : 5;
          await new Promise((r) => setTimeout(r, delay));
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      expect(report.checks.map((c) => c.id)).toEqual([
        "lint",
        "typecheck",
        "tests",
        "knip",
        "jscpd",
      ]);
    } finally {
      cleanup(root);
    }
  });

  it("clamps pool width by availableMemMb and reports the sizing", async () => {
    const root = makeApplicableRepo();
    try {
      const state = { inFlight: 0, max: 0 };
      let spawned = 0;
      const report = await runDoctorChecks(root, {
        checks: ["lint", "typecheck", "tests", "knip", "jscpd"],
        jobs: 4,
        availableMemMb: 1500, // 1500 / 1024 -> a single worker fits the budget
        spawn: async () => {
          spawned++;
          state.inFlight++;
          state.max = Math.max(state.max, state.inFlight);
          await new Promise((r) => setTimeout(r, 5));
          state.inFlight--;
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      expect(report.jobs).toEqual({
        requested: 4,
        effective: 1,
        availableMemMb: 1500,
        clamped: true,
      });
      expect(state.max).toBe(1);
      expect(spawned).toBe(5); // every check still ran, just serially
      expect(report.checks).toHaveLength(5); // and the pool completed: every slot filled
      expect(report.checks.map((c) => c.id)).toEqual([
        "lint",
        "typecheck",
        "tests",
        "knip",
        "jscpd",
      ]);
    } finally {
      cleanup(root);
    }
  });

  it("reports unclamped sizing when memory is ample", async () => {
    const root = makeApplicableRepo();
    try {
      const report = await runDoctorChecks(root, {
        checks: ["lint"],
        jobs: 4,
        availableMemMb: 8192,
        spawn: () => ({ exitCode: 0, stdout: "", stderr: "" }),
      });
      expect(report.jobs).toEqual({
        requested: 4,
        effective: 4,
        availableMemMb: 8192,
        clamped: false,
      });
    } finally {
      cleanup(root);
    }
  });

  it("throws on invalid jobs", () => {
    const root = makeApplicableRepo();
    try {
      expect(() => runDoctorChecks(root, { checks: ["lint"], jobs: 0 })).toThrow(
        /jobs must be an integer >= 1/,
      );
      expect(() => runDoctorChecks(root, { checks: ["lint"], jobs: 1.5 })).toThrow(
        /jobs must be an integer >= 1/,
      );
    } finally {
      cleanup(root);
    }
  });
});

describe("todo precision", () => {
  it("skips markers outside comments and inside test files", async () => {
    const root = makeRepo();
    try {
      write({
        root,
        rel: "src/a.ts",
        content:
          "const m = x === \"FIXME\" ? \"FIXME\" : \"TODO\";\n// TODO: real work\n// TODO\n// TODO: x\n",
      });
      write({ root, rel: "src/a.test.ts", content: "// TODO: scaffold\n" });
      write({ root, rel: "__tests__/b.ts", content: "// TODO: fixture\n" });
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const findings = report.checks[0]?.findings ?? [];
      expect(findings).toHaveLength(1);
      expect(findings[0]?.message).toBe("real work");
      expect(findings[0]?.line).toBe(2);
    } finally {
      cleanup(root);
    }
  });

  it("ignores prose mentions of todo/FIXME without action-item shape", async () => {
    const root = makeRepo();
    try {
      write({
        root,
        rel: "src/a.ts",
        content: [
          " *   tests, knip, jscpd, todo, scratchpad)",
          " *   todo       TODO/FIXME comments in code (pure FS scan)",
          "/** Scan one file for TODO/FIXME lines; skips oversized files. */",
          "// Open-class: \"deferred\", \"todo\", \"research needed\", \"follow-up\".",
          "// TODO: real work",
        ].join("\n") + "\n",
      });
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const findings = report.checks[0]?.findings ?? [];
      expect(findings).toHaveLength(1);
      expect(findings[0]?.message).toBe("real work");
    } finally {
      cleanup(root);
    }
  });

  it("orders FIXME before TODO, then by file and line", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "src/b.ts", content: "// FIXME: later file\n// TODO: second\n" });
      write({
        root,
        rel: "src/a.ts",
        content: "// TODO: first\n// FIXME: urgent\n// TODO: third\n",
      });
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const findings = report.checks[0]?.findings ?? [];
      expect(findings.map((f) => `${f.rule} ${f.file}:${f.line}`)).toEqual([
        "FIXME src/a.ts:2",
        "FIXME src/b.ts:1",
        "TODO src/a.ts:1",
        "TODO src/a.ts:3",
        "TODO src/b.ts:2",
      ]);
    } finally {
      cleanup(root);
    }
  });

  it("skips an unreadable source file but still reports the readable ones", async () => {
    // chmod 000 cannot fail to be created as root, and root reads everything,
    // so the EACCES path is unreachable there. Same guard as clean.test.ts.
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const root = makeRepo();
    const hidden = join(root, "src", "b.ts");
    try {
      write({ root, rel: "src/a.ts", content: "// TODO: readable one here\n" });
      write({ root, rel: "src/b.ts", content: "// TODO: hidden one here\n" });
      chmodSync(hidden, 0o000);
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const findings = report.checks[0]?.findings ?? [];
      // The unreadable file is dropped, not fatal: the check still reports and
      // the rest of the tree still gets scanned.
      expect(findings.map((f) => f.message)).toEqual(["readable one here"]);
      expect(report.checks[0]?.ok).toBe(true);
      expect(checkExitCode(report)).toBe(0);
    } finally {
      chmodSync(hidden, 0o600);
      cleanup(root);
    }
  });

  it("skips an unreadable directory and still reports the readable tree", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const root = makeRepo();
    const locked = join(root, "src", "locked");
    try {
      write({ root, rel: "src/a.ts", content: "// TODO: visible one here\n" });
      write({ root, rel: "src/locked/b.ts", content: "// TODO: hidden one here\n" });
      chmodSync(locked, 0o000);
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const findings = report.checks[0]?.findings ?? [];
      // The walk skips the directory it cannot read instead of aborting: the
      // sibling file is still found and the check is not a failure.
      expect(findings.map((f) => f.message)).toEqual(["visible one here"]);
      expect(report.checks[0]?.ok).toBe(true);
      expect(checkExitCode(report)).toBe(0);
    } finally {
      chmodSync(locked, 0o755);
      cleanup(root);
    }
  });
});

describe("scratchpad check", () => {
  const TINY = { warnMb: 0.001, errorMb: 0.002, orphanWarn: 100, oldestWarnDays: 30 };
  const DAY = 24 * 60 * 60 * 1000;

  it("under thresholds is ok with the numbers in notes", () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".tmp/cov-a/f.txt", content: "x".repeat(40) });
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: DEFAULT_SCRATCHPAD_THRESHOLDS,
      });
      expect(res.id).toBe("scratchpad");
      expect(res.tool).toBe("scratchpad");
      expect(res.ok).toBe(true);
      expect(res.skipped).toBeUndefined();
      expect(res.findings).toEqual([]);
      expect(res.notes?.[0]).toMatch(/^total /);
      expect(res.notes?.join("\n")).toContain("orphans: 0 *.tmp");
      expect(res.notes?.join("\n")).toContain("cov-a");
    } finally {
      cleanup(root);
    }
  });

  it("over errorMb reports an error finding that fails checkExitCode", () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".tmp/big.bin", content: "x".repeat(4096) }); // 0.0039 MB > 0.002
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: TINY,
      });
      const size = res.findings.find((f) => f.rule === "scratchpad:size");
      expect(size?.severity).toBe("error");
      expect(size?.kind).toBe("bug");
      expect(size?.message).toContain("threshold");
      expect(checkExitCode({ version: 1, root, checks: [res] })).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("between warnMb and errorMb is a warning only (exit 0)", () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".tmp/med.bin", content: "x".repeat(4096) });
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: { ...TINY, errorMb: 1 },
      });
      expect(res.findings).toHaveLength(1);
      expect(res.findings[0]?.rule).toBe("scratchpad:size");
      expect(res.findings[0]?.severity).toBe("warning");
      expect(res.findings[0]?.kind).toBe("task");
      expect(checkExitCode({ version: 1, root, checks: [res] })).toBe(0);
    } finally {
      cleanup(root);
    }
  });

  it("orphan *.tmp count over the limit is an error", () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".tmp/a.tmp", content: "x" });
      write({ root, rel: ".tmp/b.tmp", content: "x" });
      write({ root, rel: ".tmp/c.tmp", content: "x" });
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: { ...TINY, orphanWarn: 2 },
      });
      const orphans = res.findings.find((f) => f.rule === "scratchpad:orphans");
      expect(orphans?.severity).toBe("error");
      expect(orphans?.message).toContain("3");
      expect(checkExitCode({ version: 1, root, checks: [res] })).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("oldest artifact over oldestWarnDays is a warning", () => {
    const root = makeRepo();
    try {
      const now = 1_800_000_000_000;
      write({ root, rel: ".tmp/old.tmp", content: "x" });
      const stale = new Date(now - 40 * DAY);
      utimesSync(join(root, ".tmp", "old.tmp"), stale, stale);
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: TINY,
        nowMs: now,
      });
      const age = res.findings.find((f) => f.rule === "scratchpad:age");
      expect(age?.severity).toBe("warning");
      expect(age?.message).toContain("40.0 days");
      expect(res.notes?.join("\n")).toContain("40.0 days");
      expect(checkExitCode({ version: 1, root, checks: [res] })).toBe(0);
    } finally {
      cleanup(root);
    }
  });

  it("missing scratch dir is a clean skip", () => {
    const root = makeRepo();
    try {
      const res = runScratchpad({
        scratchRoot: join(root, "no-such-tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: DEFAULT_SCRATCHPAD_THRESHOLDS,
      });
      expect(res.ok).toBe(true);
      expect(res.skipped).toContain("no scratchpad dir at");
      expect(res.findings).toEqual([]);
    } finally {
      cleanup(root);
    }
  });

  it("empty scratch dir reports no oldest artifact", () => {
    const root = makeRepo();
    try {
      mkdirSync(join(root, ".tmp"), { recursive: true });
      const res = runScratchpad({
        scratchRoot: join(root, ".tmp"),
        cfg: DEFAULT_SCRATCH_CONFIG,
        thresholds: TINY,
      });
      expect(res.ok).toBe(true);
      expect(res.notes?.some((n) => n.includes("oldest artifact: none"))).toBe(true);
    } finally {
      cleanup(root);
    }
  });

  it("lint check on a repo with no linter config reports not applicable", async () => {
    const root = makeRepo();
    try {
      const report = await runDoctorChecks(root, { checks: ["lint"], jobs: 1 });
      expect(report.checks[0]?.skipped).toContain("not applicable");
    } finally {
      cleanup(root);
    }
  });

  it("reports a lint check whose repo vanished between detection and the run", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "eslint.config.js", content: "export default [];\n" });
      write({ root, rel: "package.json", content: JSON.stringify({ scripts: { test: "true" } }) });
      // applicableChecks() detected lint, then the tests check's spawn pulls
      // the repo out from under runLint's own detectProject() call. Detection
      // failure must become a failed lint row, not an unhandled throw.
      const report = await runDoctorChecks(root, {
        checks: ["tests", "lint"],
        jobs: 1,
        spawn: () => {
          rmSync(root, { recursive: true, force: true });
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      const lint = report.checks[1]!;
      expect(lint.id).toBe("lint");
      expect(lint.ok).toBe(false);
      expect(lint.error).toContain("detection failed");
      expect(lint.error).toContain("is not a directory");
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("largestDirs orders, caps, and tolerates a missing root", () => {
    const root = makeRepo();
    try {
      write({ root, rel: "a/f.txt", content: "xxx" }); // 3 bytes
      write({ root, rel: "b/f.txt", content: "xxxxxxx" }); // 7 bytes
      write({ root, rel: "c/deep/g.txt", content: "xx" }); // 2 bytes, nested one level down
      write({ root, rel: "loose.txt", content: "x" }); // a file is never a dir entry
      expect(largestDirs(root, 2)).toEqual([
        { path: join(root, "b"), bytes: 7 },
        { path: join(root, "a"), bytes: 3 },
      ]);
      expect(largestDirs(root, 0)).toEqual([]);
      expect(largestDirs(join(root, "missing"), 5)).toEqual([]);
    } finally {
      cleanup(root);
    }
  });

  it("runDoctorChecks wires opts.scratch and leaves other checks intact", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".tmp/med.tmp", content: "y".repeat(2048) }); // 0.00195 MB: warn, not error
      const report = await runDoctorChecks(root, {
        checks: ["todo", "scratchpad"],
        scratch: {
          config: DEFAULT_SCRATCH_CONFIG,
          thresholds: { ...TINY, errorMb: 1 },
          rootDir: ".tmp",
        },
      });
      expect(report.checks.map((c) => c.id)).toEqual(["todo", "scratchpad"]);
      const sp = report.checks[1];
      expect(sp?.tool).toBe("scratchpad");
      expect(sp?.findings.map((f) => f.rule)).toEqual(["scratchpad:size"]);
      expect(sp?.findings[0]?.severity).toBe("warning");
      expect(checkExitCode(report)).toBe(0);

      // Without opts.scratch the defaults apply (root/.tmp, 100/500 MB,
      // orphanWarn 100): the tiny fixture stays far under every threshold.
      const bare = await runDoctorChecks(root, { checks: ["scratchpad"] });
      expect(bare.checks[0]?.id).toBe("scratchpad");
      expect(bare.checks[0]?.findings).toEqual([]);
    } finally {
      cleanup(root);
    }
  });
});

describe("parser edge shapes", () => {
  it("parseTestOutput falls back to a failure-count summary", () => {
    expect(parseTestOutput("5 tests failed")).toEqual([
      { name: "5 failing (see test output)" },
    ]);
  });

  it("parseTestOutput ignores scratch-prune prose but reads failure summaries", () => {
    expect(parseTestOutput("fail ? freed 0 B across 0 candidate(s) (1 failed)\n")).toEqual([]);
    expect(parseTestOutput(" 4 fail").map((f) => f.name)).toEqual([
      "4 failing (see test output)",
    ]);
    expect(parseTestOutput("1 failing").map((f) => f.name)).toEqual([
      "1 failing (see test output)",
    ]);
    expect(parseTestOutput("1 test failed").map((f) => f.name)).toEqual([
      "1 failing (see test output)",
    ]);
  });

  it("parseOxlintJson throws on unparseable output", () => {
    expect(() => parseOxlintJson("not json", "/r")).toThrow("unparseable");
  });

  it("parseKnipIssues reads the legacy keyed shape (no issues array)", () => {
    const out = parseKnipIssues({
      files: ["src/only-file.ts"],
      exports: [{ symbol: "unused", file: "src/a.ts", line: 4 }],
      dependencies: [{ name: "left-pad" }],
      devDependencies: [{ name: "tsx" }],
      unlisted: [{ specifier: "missing-pkg" }],
      unresolved: [{ name: "gone" }],
      types: ["SomeType"],
      binaries: "not-an-array",
    });
    expect(out).toEqual([
      { kind: "file", file: "", name: "src/only-file.ts" },
      { kind: "export", file: "", name: "unused", line: 4 },
      { kind: "dependency", file: "", name: "left-pad" },
      { kind: "dependency", file: "", name: "tsx" },
      { kind: "dependency", file: "", name: "missing-pkg" },
      { kind: "issue", file: "", name: "gone" },
      { kind: "issue", file: "", name: "SomeType" },
    ]);
  });
});

describe("runner failure and report paths", () => {
  it("runs oxlint and surfaces an unparseable report as a check error", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".oxlintrc.json", content: "{}" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(root, {
        checks: ["lint"],
        spawn: () => ({ exitCode: 1, stdout: "not json", stderr: "boom" }),
      });
      const lint = report.checks[0]!;
      expect(lint.tool).toBe("oxlint");
      expect(lint.ok).toBe(false);
      expect(lint.error).toContain("oxlint failed");
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("runs oxlint and maps diagnostics to findings", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".oxlintrc.json", content: "{}" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(root, {
        checks: ["lint"],
        spawn: () => ({
          exitCode: 1,
          stdout: JSON.stringify({
            diagnostics: [
              {
                message: "No debugger",
                code: "eslint(no-debugger)",
                severity: "error",
                filename: join(root, "src", "a.ts"),
                labels: [{ span: { line: 1 } }],
              },
            ],
          }),
          stderr: "",
        }),
      });
      expect(report.checks[0]?.tool).toBe("oxlint");
      expect(report.checks[0]?.findings[0]?.rule).toBe("eslint(no-debugger)");
    } finally {
      cleanup(root);
    }
  });

  it("reports a failing test command with no parseable failures", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "package.json", content: JSON.stringify({ scripts: { test: "true" } }) });
      const report = await runDoctorChecks(root, {
        checks: ["tests"],
        spawn: () => ({ exitCode: 3, stdout: "boom", stderr: "" }),
      });
      const tests = report.checks[0]!;
      expect(tests.ok).toBe(false);
      expect(tests.error).toContain("exited 3");
    } finally {
      cleanup(root);
    }
  });

  it("runs the test command through the real spawn when none is injected", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "package.json", content: JSON.stringify({ scripts: { test: "true" } }) });
      const report = await runDoctorChecks(root, { checks: ["tests"] }, "true");
      expect(report.checks[0]?.ok).toBe(true);
      expect(report.checks[0]?.findings).toEqual([]);
    } finally {
      cleanup(root);
    }
  });

  it("surfaces a knip crash and maps knip issues to findings", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "knip.json", content: "{}" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const crashed = await runDoctorChecks(root, {
        checks: ["knip"],
        spawn: () => ({ exitCode: 2, stdout: "not json", stderr: "knip blew up" }),
      });
      expect(crashed.checks[0]?.ok).toBe(false);
      expect(crashed.checks[0]?.error).toContain("knip failed");

      const ok = await runDoctorChecks(root, {
        checks: ["knip"],
        spawn: () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            issues: [
              {
                file: "src/a.ts",
                files: [{ name: "src/a.ts", line: 3 }],
                exports: [{ symbol: "unused" }],
                dependencies: [{ name: "left-pad" }],
              },
              { file: "src/b.ts", types: ["SomeType"] },
            ],
          }),
          stderr: "",
        }),
      });
      const findings = ok.checks[0]?.findings ?? [];
      expect(findings.map((f) => f.rule)).toEqual([
        "knip:file",
        "knip:export",
        "knip:dependency",
        "knip:issue",
      ]);
      expect(findings[3]?.severity).toBe("error");
      expect(checkExitCode(ok)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("maps a jscpd report file to duplication findings", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: ".jscpd.json", content: "{}" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(root, {
        checks: ["jscpd"],
        spawn: (cmd) => {
          const outDir = cmd[cmd.indexOf("-o") + 1]!;
          writeFileSync(
            join(outDir, "jscpd-report.json"),
            JSON.stringify({
              duplicates: [
                {
                  firstFile: { name: join(root, "src", "a.ts"), startLoc: { line: 4 } },
                  secondFile: { name: join(root, "src", "b.ts"), startLoc: { line: 30 } },
                  lines: 12,
                },
              ],
            }),
          );
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      const jscpd = report.checks[0]!;
      expect(jscpd.ok).toBe(true);
      expect(jscpd.findings).toHaveLength(1);
      expect(jscpd.findings[0]?.file).toBe("src/a.ts");
      expect(jscpd.findings[0]?.line).toBe(4);
      expect(jscpd.findings[0]?.rule).toBe("duplication");
      expect(jscpd.findings[0]?.message).toContain("src/a.ts:4 ↔ src/b.ts:30");
    } finally {
      cleanup(root);
    }
  });
});

describe("check subprocess timeout", () => {
  const tsRepo = () => {
    const root = makeRepo();
    write({ root, rel: "tsconfig.json", content: "{}\n" });
    write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
    return root;
  };

  it("reports a timeout check error naming the command and budget, without hanging", async () => {
    const root = tsRepo();
    try {
      let seen: number | undefined;
      const report = await runDoctorChecks(root, {
        checks: ["typecheck"],
        timeoutMs: 25,
        // oxlint-disable-next-line giwt-style/options-object-params -- interface-pinned test stub
        spawn: (_cmd, _cwd, timeoutMs) => {
          seen = timeoutMs;
          return new Promise<never>(() => {}); // wedged forever
        },
      });
      const typecheck = report.checks[0]!;
      expect(seen).toBe(25);
      expect(typecheck.ok).toBe(false);
      expect(typecheck.error).toContain("timed out after 25ms");
      expect(typecheck.error).toContain("tsc");
      expect(typecheck.findings).toEqual([]);
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("passes the configured budget to the injected spawn, defaulting to 120s", async () => {
    const root = makeRepo();
    try {
      write({
        root,
        rel: "package.json",
        content: JSON.stringify({ scripts: { test: "bun test" } }),
      });
      const seen: number[] = [];
      const record = (n: number) => {
        seen.push(n);
        return { exitCode: 0, stdout: "", stderr: "" };
      };
      await runDoctorChecks(root, {
        checks: ["tests"],
        timeoutMs: 250,
        // oxlint-disable-next-line giwt-style/options-object-params -- interface-pinned test stub
        spawn: (_cmd, _cwd, timeoutMs) => record(timeoutMs ?? -1),
      });
      await runDoctorChecks(root, {
        checks: ["tests"],
        // oxlint-disable-next-line giwt-style/options-object-params -- interface-pinned test stub
        spawn: (_c, _w, t) => record(t ?? -1),
      });
      expect(seen).toEqual([250, CHECK_TIMEOUT_DEFAULT_MS]);
      expect(CHECK_TIMEOUT_DEFAULT_MS).toBe(120_000);
    } finally {
      cleanup(root);
    }
  });

  it("kills a real wedged subprocess and reports the timeout", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "package.json", content: JSON.stringify({ scripts: { test: "sleep" } }) });
      const started = Date.now();
      const report = await runDoctorChecks(root, { checks: ["tests"], timeoutMs: 300 }, "sleep 30");
      const tests = report.checks[0]!;
      expect(Date.now() - started).toBeLessThan(5000);
      expect(tests.ok).toBe(false);
      expect(tests.error).toContain("timed out after 300ms");
      expect(tests.error).toContain("sleep 30");
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  // Regression: the test above only proves the REPORT came back on time, which
  // a bare Promise.race guarantees even if the child keeps running — so it
  // passed while `sleep 30` outlived the 300ms budget by ~29.7s. Assert on the
  // process, not the report: this is what "kills the child on expiry" means.
  it("actually kills the child process, it does not merely stop waiting", async () => {
    const root = makeRepo();
    try {
      // The fixture path is unique per test (mkdtemp), so pgrep cannot match
      // another test's child — and `pgrep` never matches itself.
      const script = join(root, "wedge.sh");
      write({ root, rel: "package.json", content: JSON.stringify({ scripts: { test: script } }) });
      write({ root, rel: "wedge.sh", content: "#!/bin/sh\nsleep 20\n" });
      chmodSync(script, 0o755);

      const alive = () => Bun.spawnSync(["pgrep", "-f", script]).stdout.toString().trim() !== "";

      const report = await runDoctorChecks(
        root,
        { checks: ["tests"], timeoutMs: 300 },
        script,
      );
      expect(report.checks[0]!.error).toContain("timed out after 300ms");
      // Give SIGKILL a beat to land and any reaping to settle.
      await Bun.sleep(400);
      expect(alive()).toBe(false);
    } finally {
      cleanup(root);
    }
  });

  // durationMs was shipped with no production caller: `.event()` was invoked
  // only from runlog.test.ts, so `giwt runs --json` never carried a duration
  // for any real run. The pool is the one place with steps worth timing, so it
  // records each completed check. This pins that wiring.
  it("records each completed check as a run event", async () => {
    const root = tsRepo();
    try {
      write({
        root,
        rel: "package.json",
        content: JSON.stringify({ scripts: { test: "bun test" } }),
      });
      const events: { step: string; status: string; detail?: string; }[] = [];
      const recorder = {
        // oxlint-disable-next-line giwt-style/options-object-params -- interface-pinned test stub
        event: (step: string, status: string, detail?: string) =>
          events.push({ step, status, ...(detail !== undefined ? { detail } : {}) }),
      } as unknown as RunRecorder;
      await runDoctorChecks(root, {
        checks: ["typecheck", "tests"],
        jobs: 1,
        spawn: () => ({ exitCode: 0, stdout: "", stderr: "" }),
        recorder,
      });
      // One event per completed check, named by check id.
      expect(events.map((e) => e.step).sort()).toEqual(["check:tests", "check:typecheck"]);
      expect(events.every((e) => e.status === "ok")).toBe(true);
    } finally {
      cleanup(root);
    }
  });

  it("records a failed check as a fail event carrying its error", async () => {
    const root = tsRepo();
    try {
      write({
        root,
        rel: "package.json",
        content: JSON.stringify({ scripts: { test: "bun test" } }),
      });
      const events: { step: string; status: string; detail?: string; }[] = [];
      const recorder = {
        // oxlint-disable-next-line giwt-style/options-object-params -- interface-pinned test stub
        event: (step: string, status: string, detail?: string) =>
          events.push({ step, status, ...(detail !== undefined ? { detail } : {}) }),
      } as unknown as RunRecorder;
      await runDoctorChecks(root, {
        checks: ["tests"],
        timeoutMs: 30,
        spawn: () => new Promise<never>(() => {}), // wedged -> timeout
        recorder,
      });
      expect(events).toHaveLength(1);
      expect(events[0]!.step).toBe("check:tests");
      expect(events[0]!.status).toBe("fail");
      expect(events[0]!.detail).toContain("timed out after 30ms");
    } finally {
      cleanup(root);
    }
  });

  it("throws on an invalid timeoutMs", () => {
    const root = tsRepo();
    try {
      expect(() => runDoctorChecks(root, { checks: ["typecheck"], timeoutMs: 0 })).toThrow(
        /timeoutMs must be an integer >= 1/,
      );
      expect(() => runDoctorChecks(root, { checks: ["typecheck"], timeoutMs: 1.5 })).toThrow(
        /timeoutMs must be an integer >= 1/,
      );
    } finally {
      cleanup(root);
    }
  });
});

describe("finding cap transparency (BUG-doctor-check-caps)", () => {
  const tscErrors = (n: number): string =>
    Array.from(
      { length: n },
      (_, i) => `src/a.ts(${i + 1},1): error TS2322: bad ${i + 1}`,
    ).join("\n");

  it("records the pre-cap total when typecheck findings exceed the cap", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "tsconfig.json", content: "{}\n" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(root, {
        checks: ["typecheck"],
        spawn: () => ({ exitCode: 2, stdout: tscErrors(25), stderr: "" }),
      });
      const typecheck = report.checks[0]!;
      expect(typecheck.findings).toHaveLength(20);
      // The omission notice the renderer prints is derived from this field:
      // without it the truncation is silent again.
      expect(typecheck.findingsTotal).toBe(25);
      expect(checkExitCode(report)).toBe(1);
    } finally {
      cleanup(root);
    }
  });

  it("omits findingsTotal when nothing was truncated", async () => {
    const root = makeRepo();
    try {
      write({ root, rel: "tsconfig.json", content: "{}\n" });
      write({ root, rel: "src/a.ts", content: "export const x = 1;\n" });
      const report = await runDoctorChecks(root, {
        checks: ["typecheck"],
        spawn: () => ({ exitCode: 2, stdout: tscErrors(3), stderr: "" }),
      });
      const typecheck = report.checks[0]!;
      expect(typecheck.findings).toHaveLength(3);
      expect(typecheck.findingsTotal).toBeUndefined();
    } finally {
      cleanup(root);
    }
  });

  it("records the pre-cap total for the todo check above the cap", async () => {
    const root = makeRepo();
    try {
      const markers = Array.from(
        { length: 25 },
        (_, i) => `// TODO: item ${i + 1}\n`,
      ).join("");
      write({ root, rel: "src/a.ts", content: markers });
      const report = await runDoctorChecks(root, { checks: ["todo"] });
      const todo = report.checks[0]!;
      expect(todo.findings).toHaveLength(20);
      expect(todo.findingsTotal).toBe(25);
    } finally {
      cleanup(root);
    }
  });
});
