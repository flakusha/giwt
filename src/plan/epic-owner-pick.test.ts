// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertIndexUnedited, verifyIndexStamp, writeIndexStamp } from "../tickets/index-stamp";
import type { WorktreeConfig } from "../utils/config";
import { DEFAULT_SETTINGS } from "../utils/settings";
import {
  pickEpicOwner,
  runEpicOwnerPick,
  scanEpicTitles,
  splitEpicCandidates,
} from "./epic-owner-pick";

const SLUGS = new Set([
  "epic-chat-lifecycle-moderation",
  "epic-assistant-gm-flows",
  "epic-housing",
  "epic-housing-base-building",
  "epic-character-core-system",
  "epic-immersion-presentation",
  "epic-visual-novel-mode",
  "epic-aux-enrichment-pipeline",
  "epic-avatar-alpha-vn-layering",
  "epic-wardrobe-avatar-variants",
]);

const TITLES: Record<string, string> = {
  "Character Core System": "epic-character-core-system",
  "Immersion & Presentation": "epic-immersion-presentation",
  "Avatar Alpha Channel + VN Layering": "epic-avatar-alpha-vn-layering",
};

describe("splitEpicCandidates", () => {
  test("comma list splits in author order", () => {
    expect(splitEpicCandidates("epic-assistant-gm-flows, epic-chat-lifecycle-moderation"))
      .toEqual(["epic-assistant-gm-flows", "epic-chat-lifecycle-moderation"]);
  });

  test("slash list splits; slash inside parens does not", () => {
    expect(splitEpicCandidates("epic-housing (umbrella) / epic-housing-base-building (design)"))
      .toEqual(["epic-housing", "epic-housing-base-building"]);
    expect(splitEpicCandidates("Asset Platform Capabilities (Messenger/Social Patterns)"))
      .toEqual(["Asset Platform Capabilities"]);
  });

  test("semicolon splits; .md suffix and backticks strip", () => {
    expect(
      splitEpicCandidates(
        "`epic-logging-telemetry.md` (logging), `epic-aux-enrichment-pipeline.md` (storage)",
      ),
    )
      .toEqual(["epic-logging-telemetry", "epic-aux-enrichment-pipeline"]);
    expect(splitEpicCandidates("Emotion Avatar Message Binding; Visual Novel Mode"))
      .toEqual(["Emotion Avatar Message Binding", "Visual Novel Mode"]);
  });

  test("+ joins candidates only with parenthetical role notes", () => {
    expect(splitEpicCandidates("epic-a.md (research) + epic-b.md (impl)"))
      .toEqual(["epic-a", "epic-b"]);
    expect(splitEpicCandidates("Avatar Alpha Channel + VN Layering"))
      .toEqual(["Avatar Alpha Channel + VN Layering"]);
  });
});

describe("pickEpicOwner", () => {
  test("first existing slug wins", () => {
    expect(
      pickEpicOwner({
        value: "epic-assistant-gm-flows, epic-chat-lifecycle-moderation",
        slugs: SLUGS,
        titles: TITLES,
      }),
    )
      .toBe("epic-assistant-gm-flows");
    expect(
      pickEpicOwner({
        value: "epic-chat-lifecycle-moderation, epic-assistant-gm-flows",
        slugs: SLUGS,
        titles: TITLES,
      }),
    )
      .toBe("epic-chat-lifecycle-moderation");
  });

  test("skips a dangling first candidate for the first that resolves", () => {
    expect(pickEpicOwner({ value: "epic-missing, epic-housing", slugs: SLUGS, titles: TITLES }))
      .toBe("epic-housing");
  });

  test("exact legacy title resolves; near-miss does not", () => {
    expect(pickEpicOwner({ value: "Character Core System", slugs: SLUGS, titles: TITLES })).toBe(
      "epic-character-core-system",
    );
    expect(
      pickEpicOwner({ value: "Avatar Alpha Channel + VN Layering", slugs: SLUGS, titles: TITLES }),
    )
      .toBe("epic-avatar-alpha-vn-layering");
    expect(pickEpicOwner({ value: "character core system", slugs: SLUGS, titles: TITLES }))
      .toBeNull();
  });

  test("title/slug mix resolves through the table", () => {
    expect(
      pickEpicOwner({
        value: "Avatar Alpha Channel + VN Layering; Visual Novel Mode",
        slugs: SLUGS,
        titles: TITLES,
      }),
    )
      .toBe("epic-avatar-alpha-vn-layering");
  });

  test("whole-value exact title wins over splitting on its separator", () => {
    expect(pickEpicOwner({
      value: "Wardrobe / Loadout Avatar Variants",
      slugs: SLUGS,
      titles: {
        ...TITLES,
        "Wardrobe / Loadout Avatar Variants": "epic-wardrobe-avatar-variants",
      },
    })).toBe("epic-wardrobe-avatar-variants");
  });

  test("unresolvable values return null", () => {
    expect(
      pickEpicOwner({ value: "NPC/Actor System, NPC Navigation", slugs: SLUGS, titles: TITLES }),
    ).toBeNull();
    expect(pickEpicOwner({ value: "proposed:epic-3d-avatars", slugs: SLUGS, titles: TITLES }))
      .toBeNull();
    expect(pickEpicOwner({ value: "Epic 26 (Avatar & Expression)", slugs: SLUGS, titles: TITLES }))
      .toBeNull();
    expect(pickEpicOwner({ value: "(none)", slugs: SLUGS, titles: TITLES })).toBeNull();
    expect(pickEpicOwner({ value: "", slugs: SLUGS, titles: TITLES })).toBeNull();
  });

  test("already-canonical single slug passes through", () => {
    expect(pickEpicOwner({ value: "epic-housing", slugs: SLUGS, titles: TITLES })).toBe(
      "epic-housing",
    );
  });
});

function scanFixture(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "epic-owner-pick-"));
  try {
    for (const [name, body] of Object.entries(files)) {
      writeFileSync(join(dir, name), body);
    }
    return scanEpicTitles(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("scanEpicTitles", () => {
  test("reads both H1 dialects off disk", () => {
    const { titles, ambiguous } = scanFixture({
      "epic-character-core-system.md": "# EPIC: Character Core System\n",
      "epic-nsfw-game-mechanics.md": "# Epic: AO NSFW Game Mechanics\n",
      "epic-no-heading.md": "just prose\n",
      "README.md": "# EPIC: Not An Epic\n",
    });
    expect(titles["Character Core System"]).toBe("epic-character-core-system");
    expect(titles["AO NSFW Game Mechanics"]).toBe("epic-nsfw-game-mechanics");
    expect(Object.keys(titles).length).toBe(2);
    expect(ambiguous).toEqual([]);
  });

  test("duplicate titles keep the first file and report the rest", () => {
    const { titles, ambiguous } = scanFixture({
      "epic-a-frontend-internationalization.md": "# EPIC: Internationalization (i18n)\n",
      "epic-b-frontend-i18n.md": "# EPIC: Internationalization (i18n)\n",
      "epic-c-unrelated.md": "# EPIC: Unrelated\n",
    });
    expect(titles["Internationalization (i18n)"]).toBe("epic-a-frontend-internationalization");
    expect(titles["Unrelated"]).toBe("epic-c-unrelated");
    expect(ambiguous.length).toBe(1);
    expect(ambiguous[0]).toContain("Internationalization (i18n)");
    expect(ambiguous[0]).toContain("epic-b-frontend-i18n");
  });

  test("a duplicate spanning the two H1 dialects is reported once", () => {
    const { titles, ambiguous } = scanFixture({
      "epic-a-dup.md": "# EPIC: Shared Title\n",
      "epic-b-dup.md": "# Epic: Shared Title\n",
    });
    expect(titles["Shared Title"]).toBe("epic-a-dup");
    expect(ambiguous.length).toBe(1);
    expect(ambiguous[0]).toContain("epic-b-dup");
  });
});

// Resource contract (parallel-safe): the apply-path tests below each own a
// mkdtemp fixture repo; stdout is spied and restored per test.
let applyRoot = "";
afterEach(() => {
  if (applyRoot) rmSync(applyRoot, { recursive: true, force: true });
  applyRoot = "";
});

describe("runEpicOwnerPick — apply path", () => {
  const rootCases = (dir: string): WorktreeConfig => ({
    repoRoot: dir,
    worktreeRoot: dir,
    treeDir: join(dir, "tree"),
    settings: DEFAULT_SETTINGS,
  });

  function makeRepo(): string {
    const dir = applyRoot = mkdtempSync(join(tmpdir(), "epic-owner-pick-apply-"));
    mkdirSync(join(dir, ".plan", "epics"), { recursive: true });
    mkdirSync(join(dir, ".plan", "tickets"), { recursive: true });
    writeFileSync(join(dir, ".plan", "epics", "epic-alpha.md"), "# EPIC: Alpha\n");
    const ticket = join(dir, ".plan", "tickets", "t.md");
    writeFileSync(ticket, "# TASK: t\n\n**Epic:** epic-alpha, epic-beta\n");
    const indexPath = join(dir, ".plan", "tickets", "index.json");
    writeFileSync(
      indexPath,
      JSON.stringify(
        { "TASK-1": { epic: "epic-alpha, epic-beta", source: ".plan/tickets/t.md" } },
        null,
        2,
      ) + "\n",
    );
    return dir;
  }

  test("--apply collapses the epic and leaves the stamp verdict ok", async () => {
    const dir = makeRepo();
    const indexPath = join(dir, ".plan", "tickets", "index.json");
    writeIndexStamp(indexPath);
    expect(verifyIndexStamp(indexPath)).toBe("ok");

    const chunks: string[] = [];
    const spy = spyOn(process.stdout, "write").mockImplementation(
      ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as never,
    );
    try {
      await runEpicOwnerPick(["--apply"], rootCases(dir));
    } finally {
      spy.mockRestore();
    }

    const index = JSON.parse(readFileSync(indexPath, "utf8")) as Record<
      string,
      { epic: string; }
    >;
    expect(index["TASK-1"]!.epic).toBe("epic-alpha");
    expect(readFileSync(join(dir, ".plan", "tickets", "t.md"), "utf8"))
      .toContain("**Epic:** epic-alpha\n");
    expect(verifyIndexStamp(indexPath)).toBe("ok");
    expect(() => assertIndexUnedited(indexPath)).not.toThrow();
  });

  test("a manually edited index is refused before any rewrite", async () => {
    const dir = makeRepo();
    const indexPath = join(dir, ".plan", "tickets", "index.json");
    writeIndexStamp(indexPath);
    writeFileSync(indexPath, "{ \"TASK-1\": {} }\n"); // out-of-band edit

    let error: unknown;
    try {
      await runEpicOwnerPick(["--apply"], rootCases(dir));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("manually edited");
    expect(readFileSync(indexPath, "utf8")).toBe("{ \"TASK-1\": {} }\n");
  });

  test("a repo with tickets but no .plan/epics/ dir does not crash", async () => {
    const dir = applyRoot = mkdtempSync(join(tmpdir(), "epic-owner-pick-noepics-"));
    mkdirSync(join(dir, ".plan", "tickets"), { recursive: true });
    const indexPath = join(dir, ".plan", "tickets", "index.json");
    writeFileSync(
      indexPath,
      JSON.stringify(
        { "TASK-1": { epic: "epic-alpha, epic-beta", source: ".plan/tickets/t.md" } },
        null,
        2,
      ) + "\n",
    );
    writeIndexStamp(indexPath);

    const chunks: string[] = [];
    const spy = spyOn(process.stdout, "write").mockImplementation(
      ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as never,
    );
    try {
      await runEpicOwnerPick(["--apply"], rootCases(dir));
    } finally {
      spy.mockRestore();
    }

    // No epics to resolve against: nothing crashes and the value stays put
    // (unresolvable epic values are reported, never guessed).
    const index = JSON.parse(readFileSync(indexPath, "utf8")) as Record<
      string,
      { epic: string; }
    >;
    expect(index["TASK-1"]!.epic).toBe("epic-alpha, epic-beta");
  });

  test("unknown flags print usage and exit 1; --help exits 0", async () => {
    const dir = makeRepo();
    for (const [argv, code] of [["--bogus", 1], ["--help", 0]] as const) {
      const exitSpy = spyOn(process, "exit").mockImplementation(
        ((c: number) => {
          throw new Error(`__exit:${c}`);
        }) as never,
      );
      const chunks: string[] = [];
      const spy = spyOn(process.stdout, "write").mockImplementation(
        ((chunk: unknown) => {
          chunks.push(String(chunk));
          return true;
        }) as never,
      );
      try {
        await runEpicOwnerPick([argv], rootCases(dir));
        expect.unreachable("should have exited");
      } catch (e) {
        expect((e as Error).message).toBe(`__exit:${code}`);
      } finally {
        exitSpy.mockRestore();
        spy.mockRestore();
      }
      expect(chunks.join("")).toContain("Usage: giwt plan epic-owner-pick");
    }
  });

  test("a missing ticket index warns and returns without rewriting", async () => {
    const dir = applyRoot = mkdtempSync(join(tmpdir(), "epic-owner-pick-noindex-"));
    mkdirSync(join(dir, ".plan"), { recursive: true });
    const errChunks: string[] = [];
    const errSpy = spyOn(process.stderr, "write").mockImplementation(
      ((chunk: unknown) => {
        errChunks.push(String(chunk));
        return true;
      }) as never,
    );
    try {
      await runEpicOwnerPick([], rootCases(dir));
      expect(errChunks.join("")).toContain("ticket index not found");
    } finally {
      errSpy.mockRestore();
    }
    expect(existsSync(join(dir, ".plan", "tickets", "index.json"))).toBe(false);
  });

  test("remainder cases: ambiguous titles, missing source, headerless md, md/index disagreement", async () => {
    const dir = applyRoot = mkdtempSync(join(tmpdir(), "epic-owner-pick-remainder-"));
    mkdirSync(join(dir, ".plan", "epics"), { recursive: true });
    mkdirSync(join(dir, ".plan", "tickets"), { recursive: true });
    // Two epics claim the same title: scanEpicTitles reports the ambiguity.
    writeFileSync(join(dir, ".plan", "epics", "epic-alpha.md"), "# EPIC: Alpha\n");
    writeFileSync(join(dir, ".plan", "epics", "epic-alpha2.md"), "# EPIC: Alpha\n");
    // TASK-1: resolvable owner but the source file does not exist.
    // TASK-2: source exists but has no **Epic:** header.
    // TASK-3: index and md disagree about the owner.
    writeFileSync(join(dir, ".plan", "tickets", "t2.md"), "# TASK: two\n");
    writeFileSync(join(dir, ".plan", "tickets", "t3.md"), "# TASK: three\n\n**Epic:** epic-beta\n");
    const indexPath = join(dir, ".plan", "tickets", "index.json");
    writeFileSync(
      indexPath,
      JSON.stringify(
        {
          "TASK-1": { epic: "epic-alpha, epic-beta", source: ".plan/tickets/missing.md" },
          "TASK-2": { epic: "epic-alpha, epic-beta", source: ".plan/tickets/t2.md" },
          "TASK-3": { epic: "epic-alpha, epic-beta", source: ".plan/tickets/t3.md" },
        },
        null,
        2,
      ) + "\n",
    );
    writeIndexStamp(indexPath);

    const chunks: string[] = [];
    const spy = spyOn(process.stdout, "write").mockImplementation(
      ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as never,
    );
    try {
      await runEpicOwnerPick([], rootCases(dir));
    } finally {
      spy.mockRestore();
    }
    const out = chunks.join("");
    expect(out).toContain("ambiguous:");
    expect(out).toContain("TASK-1: owner epic-alpha but source missing");
    expect(out).toContain("TASK-2: owner epic-alpha but ticket has no Epic header");
    expect(out).toContain("TASK-3: index picks epic-alpha but md picks nothing");
  });
});
