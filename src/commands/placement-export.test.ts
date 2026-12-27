// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt placement export` — asset-pack producer (manifest + blobs). */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { placement } from "./placement";
import { classifyAsset, isSecretBasename } from "./placement-export";

let outSpy: { mockRestore: () => void; } | null = null;
let errSpy: { mockRestore: () => void; } | null = null;
let chunks: string[] = [];

function capture(): void {
  chunks = [];
  const push = (chunk: unknown): boolean => {
    chunks.push(String(chunk));
    return true;
  };
  outSpy = spyOn(process.stdout, "write").mockImplementation(push as never);
  errSpy = spyOn(process.stderr, "write").mockImplementation(push as never);
}

function captured(): string {
  return chunks.join("");
}

afterEach(() => {
  outSpy?.mockRestore();
  errSpy?.mockRestore();
  outSpy = null;
  errSpy = null;
  chunks = [];
  process.exitCode = 0;
});

function git(root: string, args: string[]): string {
  const proc = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString().trim()}`);
  }
  return proc.stdout.toString().trim();
}

interface Fixture {
  parent: string;
  root: string;
  treeDir: string;
  wt: string;
  headSha: string;
  config: WorktreeConfig;
}

function makeFixture(): Fixture {
  process.env.NO_COLOR = "1";
  setOutputFormat("simple");
  const parent = mkdtempSync(join(scratchRoot(), "giwt-export-"));
  const root = join(parent, "proj");
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q", "-b", "master", "."]);
  git(root, ["config", "user.email", "giwt-test@localhost"]);
  git(root, ["config", "user.name", "giwt test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, ["add", "a.txt"]);
  git(root, ["commit", "-q", "-m", "c1"]);
  const treeDir = join(parent, "tree");
  mkdirSync(treeDir, { recursive: true });
  const wt = join(treeDir, "feature");
  git(root, ["worktree", "add", "-q", "-b", "feature", wt, "HEAD"]);
  git(wt, ["config", "user.email", "giwt-test@localhost"]);
  const headSha = git(wt, ["rev-parse", "HEAD"]);
  mkdirSync(join(wt, "assets"), { recursive: true });
  writeFileSync(join(wt, "assets/pic.png"), "PNGDATA");
  writeFileSync(join(wt, "assets/data.json"), "{\"k\":1}");
  writeFileSync(join(wt, "assets/blob.bin"), "BIN");
  writeFileSync(join(wt, "assets/dup1.bin"), "SAME");
  writeFileSync(join(wt, "assets/dup2.bin"), "SAME");
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { parent, root, treeDir, wt, headSha, config };
}

function cleanup(fx: Fixture): void {
  rmSync(fx.parent, { recursive: true, force: true });
}

type Manifest = {
  manifest_version: number;
  pack_id: string;
  created_at: string;
  producer: { tool: string; tool_version: string; principal: string; };
  lineage: Record<string, string>;
  assets: {
    path_in_pack: string;
    sha256: string;
    size_bytes: number;
    mime_type: string;
    kind: string;
    license: string;
    rights: { consent: string; contains_personal_data: boolean; };
  }[];
  pack_sha256: string;
};

function readManifest(out: string): Manifest {
  return JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as Manifest;
}

function recomputePackSha(m: Manifest): string {
  const zeroed = { ...m, pack_sha256: "" };
  return createHash("sha256").update(JSON.stringify(zeroed, null, 2)).digest("hex");
}

function recomputePackId(m: Manifest): string {
  const h = createHash("sha256");
  for (const sha of m.assets.map((a) => a.sha256).sort()) h.update(sha);
  return `pack_${h.digest("hex").slice(0, 16)}`;
}

const HAPPY_INCLUDES = ["assets/*.png", "assets/*.json", "assets/*.bin"];

async function runExport(
  fx: Fixture,
  args: string[],
): Promise<void> {
  process.exitCode = 0;
  capture();
  await placement(["export", ...args], fx.config);
}

describe("placement export", () => {
  test("happy: pack shape, manifest schema, dedupe, lineage (sibling)", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack1");
      await runExport(fx, [
        "feature",
        "--out",
        out,
        ...HAPPY_INCLUDES.flatMap((g) => ["--include", g]),
        "--principal",
        "alice@example.com",
        "--license",
        "CC-BY-4.0",
        "--consent",
        "recorded",
        "--personal-data",
      ]);
      expect(process.exitCode).toBe(0);
      const m = readManifest(out);
      expect(Object.keys(m)).toEqual([
        "manifest_version",
        "pack_id",
        "created_at",
        "producer",
        "lineage",
        "assets",
        "pack_sha256",
      ]);
      expect(m.manifest_version).toBe(1);
      expect(m.pack_id).toBe(recomputePackId(m));
      expect(m.pack_sha256).toBe(recomputePackSha(m));
      expect(m.producer).toEqual({
        tool: "giwt placement export",
        tool_version: expect.any(String),
        principal: "alice@example.com",
      });
      expect(m.lineage.project).toBe("proj");
      expect(m.lineage.repo_root_name).toBe("proj");
      expect(m.lineage.worktree).toBe("../tree/feature");
      expect(m.lineage.branch).toBe("feature");
      expect(m.lineage.head_sha).toBe(fx.headSha);
      expect(m.lineage.placement_root).toBe("sibling");
      // 5 source files, dup1/dup2 identical -> 4 assets, 4 blobs.
      expect(m.assets).toHaveLength(4);
      expect(readdirSync(join(out, "blobs")).sort()).toEqual(
        m.assets.map((a) => a.sha256).sort(),
      );
      const shas = m.assets.map((a) => a.sha256);
      expect(shas).toEqual([...shas].sort());
      for (const a of m.assets) {
        expect(a.path_in_pack).toBe(`blobs/${a.sha256}`);
        expect(a.license).toBe("CC-BY-4.0");
        expect(a.rights).toEqual({ consent: "recorded", contains_personal_data: true });
        expect(a.size_bytes).toBe(
          readFileSync(join(out, "blobs", a.sha256)).length,
        );
      }
      const byKind = Object.fromEntries(m.assets.map((a) => [a.kind, a]));
      expect(byKind.image?.mime_type).toBe("image/png");
      expect(byKind["fragment-json"]?.mime_type).toBe("application/json");
      expect(byKind.export?.mime_type).toBe("application/octet-stream");
      const pngBlob = readFileSync(join(out, "blobs", byKind.image!.sha256), "utf8");
      expect(pngBlob).toBe("PNGDATA");
      expect(captured()).toContain(`pack ${m.pack_id} assets 4 bytes`);
      expect(captured()).toContain("blob ");
    } finally {
      cleanup(fx);
    }
  });

  test("determinism: branch vs path target, identical pack modulo created_at", async () => {
    const fx = makeFixture();
    try {
      const out1 = join(fx.parent, "pack1");
      const out2 = join(fx.parent, "pack2");
      const inc = HAPPY_INCLUDES.flatMap((g) => ["--include", g]);
      await runExport(fx, ["feature", "--out", out1, ...inc]);
      expect(process.exitCode).toBe(0);
      await runExport(fx, [fx.wt, "--out", out2, ...inc]);
      expect(process.exitCode).toBe(0);
      const m1 = readManifest(out1);
      const m2 = readManifest(out2);
      expect(m2.pack_id).toBe(m1.pack_id);
      expect(m2.assets).toEqual(m1.assets);
      expect(m2.lineage).toEqual(m1.lineage);
      expect(m1.producer.principal).toBe("giwt-test@localhost");
      expect(m1.assets[0]?.license).toBe("unknown");
      expect(m1.assets[0]?.rights.consent).toBe("unknown");
    } finally {
      cleanup(fx);
    }
  });

  test("rejects symlink in selection, no files written", async () => {
    const fx = makeFixture();
    try {
      symlinkSync(join(fx.wt, "assets/pic.png"), join(fx.wt, "assets/link.png"));
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out, "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("link.png");
      expect(existsSync(join(out, "manifest.json"))).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("rejects secret basename in selection", async () => {
    const fx = makeFixture();
    try {
      writeFileSync(join(fx.wt, "assets/.env"), "SECRET=1");
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out, "--include", "assets/.env"]);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain(".env");
      expect(existsSync(join(out, "manifest.json"))).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("rejects escaping include patterns (.. and absolute)", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out, "--include", "../outside.png"]);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("../outside.png");
      process.exitCode = 0;
      await runExport(fx, ["feature", "--out", out, "--include", "/etc/*.png"]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(out)).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("rejects empty selection", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out, "--include", "assets/*.zzz"]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(join(out, "manifest.json"))).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("rejects --out inside worktree", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.wt, "pack-out");
      await runExport(fx, ["feature", "--out", out, "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(out)).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("refuses existing manifest.json (never clobbers)", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "manifest.json"), "keep-me");
      await runExport(fx, ["feature", "--out", out, "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(1);
      expect(readFileSync(join(out, "manifest.json"), "utf8")).toBe("keep-me");
    } finally {
      cleanup(fx);
    }
  });

  test("rejects unknown branch", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      await runExport(fx, ["no-such-branch", "--out", out, "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(out)).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("usage: zero --include and bad --license fail, no out created", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out]);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("usage: giwt placement export");
      expect(existsSync(out)).toBe(false);
      process.exitCode = 0;
      await runExport(fx, [
        "feature",
        "--out",
        out,
        "--include",
        "assets/*.png",
        "--license",
        "GPL-3.0",
      ]);
      expect(process.exitCode).toBe(1);
      expect(existsSync(out)).toBe(false);
      process.exitCode = 0;
      await runExport(fx, ["feature", "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("rejects .git selection", async () => {
    const fx = makeFixture();
    try {
      const out = join(fx.parent, "pack");
      await runExport(fx, ["feature", "--out", out, "--include", ".git"]);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain(".git");
      expect(existsSync(out)).toBe(false);
    } finally {
      cleanup(fx);
    }
  });

  test("path target: detached worktree exports with empty branch", async () => {
    const fx = makeFixture();
    try {
      const det = join(fx.treeDir, "detached");
      git(fx.root, ["worktree", "add", "-q", "--detach", det, "HEAD"]);
      mkdirSync(join(det, "assets"), { recursive: true });
      writeFileSync(join(det, "assets/pic.png"), "PNGDATA");
      const out = join(fx.parent, "pack");
      await runExport(fx, [det, "--out", out, "--include", "assets/*.png"]);
      expect(process.exitCode).toBe(0);
      expect(readManifest(out).lineage.branch).toBe("");
    } finally {
      cleanup(fx);
    }
  });

  test("kind/mime mapping table + secret denylist", () => {
    expect(classifyAsset("a.png")).toEqual({ kind: "image", mimeType: "image/png" });
    expect(classifyAsset("a.jpg")).toEqual({ kind: "image", mimeType: "image/jpeg" });
    expect(classifyAsset("a.jpeg")).toEqual({ kind: "image", mimeType: "image/jpeg" });
    expect(classifyAsset("a.gif")).toEqual({ kind: "image", mimeType: "image/gif" });
    expect(classifyAsset("a.webp")).toEqual({ kind: "image", mimeType: "image/webp" });
    expect(classifyAsset("a.avif")).toEqual({ kind: "image", mimeType: "image/avif" });
    expect(classifyAsset("a.mp4")).toEqual({ kind: "video", mimeType: "video/mp4" });
    expect(classifyAsset("a.webm")).toEqual({ kind: "video", mimeType: "video/webm" });
    expect(classifyAsset("a.mov")).toEqual({ kind: "video", mimeType: "video/quicktime" });
    expect(classifyAsset("a.latent")).toEqual({
      kind: "latent",
      mimeType: "application/x-latent",
    });
    expect(classifyAsset("a.json")).toEqual({
      kind: "fragment-json",
      mimeType: "application/json",
    });
    expect(classifyAsset("a.bin")).toEqual({
      kind: "export",
      mimeType: "application/octet-stream",
    });
    expect(classifyAsset("A.PNG")).toEqual({ kind: "image", mimeType: "image/png" });
    for (
      const s of [
        ".env",
        ".env.local",
        "x.pem",
        "x.key",
        "id_rsa",
        "id_ed25519_x",
        "credentials.json",
        "x.p12",
        ".npmrc",
      ]
    ) {
      expect(isSecretBasename(s)).toBe(true);
    }
    expect(isSecretBasename("env.txt")).toBe(false);
    expect(isSecretBasename("pic.png")).toBe(false);
  });
});
