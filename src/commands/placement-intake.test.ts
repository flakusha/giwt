// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt placement intake` — bundle quarantine-verify + worktree + provenance. */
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
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { WorktreeConfig } from "../utils/config";
import { isolatedGitEnv } from "../utils/git";
import { setOutputFormat } from "../utils/output";
import { scratchRoot } from "../utils/scratch-tmp";
import { DEFAULT_SETTINGS } from "../utils/settings";
import { placement } from "./placement";
import { INTAKE_CAP_BYTES } from "./placement-intake";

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
  root: string;
  treeDir: string;
  config: WorktreeConfig;
  baseSha: string;
  cleanup: string[];
}

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "master", "."]);
  git(dir, ["config", "user.email", "giwt-test@localhost"]);
  git(dir, ["config", "user.name", "giwt test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
}

// oxlint-disable-next-line giwt-style/options-object-params -- test fixture helper, positional quadruple keeps call sites terse
function commitFile(dir: string, name: string, content: string, msg: string): string {
  writeFileSync(join(dir, name), content);
  git(dir, ["add", name]);
  git(dir, ["commit", "-q", "-m", msg]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function makeProject(): Fixture {
  process.env.NO_COLOR = "1";
  setOutputFormat("simple");
  const root = mkdtempSync(join(scratchRoot(), "giwt-intake-proj-"));
  initRepo(root);
  commitFile(root, "a.txt", "a\n", "c1");
  const baseSha = commitFile(root, "b.txt", "b\n", "c2");
  const treeDir = mkdtempSync(join(scratchRoot(), "giwt-intake-tree-"));
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { root, treeDir, config, baseSha, cleanup: [root, treeDir] };
}

function makeContributor(fx: Fixture): string {
  const dir = mkdtempSync(join(scratchRoot(), "giwt-intake-contrib-"));
  fx.cleanup.push(dir);
  git(fx.root, ["clone", "-q", fx.root, dir]);
  git(dir, ["config", "user.email", "alice@localhost"]);
  git(dir, ["config", "user.name", "alice"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["checkout", "-q", "-b", "feature"]);
  return dir;
}

function bundlePath(fx: Fixture, name = "alice.bundle"): string {
  return join(
    fx.root,
    "..",
    `giwt-intake-${name}-${process.pid}-${Math.random().toString(36).slice(2)}`,
  );
}

function records(fx: Fixture): Record<string, unknown>[] {
  const p = join(fx.config.ledgerDir ?? fx.treeDir, ".incoming.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function incomingRefs(root: string): string {
  const proc = Bun.spawnSync(["git", "-C", root, "show-ref"], {
    stdout: "pipe",
    stderr: "pipe",
    env: isolatedGitEnv(),
  });
  return proc.stdout.toString();
}

function cleanup(fx: Fixture): void {
  for (const d of fx.cleanup) rmSync(d, { recursive: true, force: true });
}

describe("placement intake", () => {
  test("happy: bundle lands worktree at sibling treeDir with provenance", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      const head = commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx);
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      await placement(["intake", bundle, "--principal", "Alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const branch = `incoming/alice-${head.slice(0, 7)}`;
      const wt = join(fx.treeDir, `incoming-alice-${head.slice(0, 7)}`);
      expect(existsSync(join(wt, ".git"))).toBe(true);
      expect(incomingRefs(fx.root)).toContain(`refs/heads/${branch}`);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      const rec = recs[0]!;
      expect(rec.state).toBe("worktree-created");
      expect(rec.reject_reason).toBeNull();
      const source = rec.source as Record<string, unknown>;
      expect(source.bundle_sha256).toBe(
        createHash("sha256").update(readFileSync(bundle)).digest("hex"),
      );
      expect((source.signature as Record<string, unknown>).status).toBe("absent");
      const refs = rec.refs as Record<string, unknown>;
      expect(refs.head).toBe(head);
      expect(refs.head_ref).toBe(branch);
      expect(refs.base_ref).toBe("master");
      expect(refs.base_sha).toBe(fx.baseSha);
      expect(refs.stale_by).toBe(0);
      const target = rec.target as Record<string, unknown>;
      expect(target.branch).toBe(branch);
      expect(target.placement).toBe("sibling");
      expect(captured()).toContain("placement intake");
    } finally {
      cleanup(fx);
    }
  });

  test("idempotent: second intake of same bundle is a no-op", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx);
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      await placement(["intake", bundle, "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      chunks = [];
      await placement(["intake", bundle, "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already received");
      expect(records(fx).length).toBe(1);
      expect(readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-")).length).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("missing prerequisite: rejected pre-mutation, project untouched", async () => {
    const fx = makeProject();
    try {
      const orphan = mkdtempSync(join(scratchRoot(), "giwt-intake-orphan-"));
      fx.cleanup.push(orphan);
      initRepo(orphan);
      const o1 = commitFile(orphan, "o1.txt", "o1\n", "o1");
      commitFile(orphan, "o2.txt", "o2\n", "o2");
      const bundle = bundlePath(fx, "missing.bundle");
      fx.cleanup.push(bundle);
      git(orphan, ["bundle", "create", bundle, `master`, `^${o1}`]);
      const before = git(fx.root, ["rev-parse", "HEAD"]);
      capture();
      await placement(["intake", bundle, "--principal", "bob"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(git(fx.root, ["rev-parse", "HEAD"])).toBe(before);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-"))).toEqual([]);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("missing prerequisites");
      expect(String(recs[0]!.reject_reason)).toContain(o1);
    } finally {
      cleanup(fx);
    }
  });

  test("symlink escape: rejected pre-mutation naming the path", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      symlinkSync("../../outside", join(contrib, "link"));
      git(contrib, ["add", "link"]);
      git(contrib, ["commit", "-q", "-m", "evil link"]);
      const bundle = bundlePath(fx, "evil.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      await placement(["intake", bundle, "--principal", "mallory"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-"))).toEqual([]);
      const recs = records(fx);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("link");
      expect((recs[0]!.verification as Record<string, unknown>).path_audit).toBe("failed");
    } finally {
      cleanup(fx);
    }
  });

  test("stale base: lands with stale_by=2 and warning", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "stale.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      commitFile(fx.root, "d.txt", "d\n", "c3-proj");
      commitFile(fx.root, "e.txt", "e\n", "c4-proj");
      capture();
      await placement(["intake", bundle, "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("stale by 2");
      const rec = records(fx)[0]!;
      expect(rec.state).toBe("worktree-created");
      expect((rec.refs as Record<string, unknown>).stale_by).toBe(2);
      expect((rec.refs as Record<string, unknown>).base_sha).toBe(fx.baseSha);
    } finally {
      cleanup(fx);
    }
  });

  test("diverged: no merge-base rejects and rolls back the incoming ref", async () => {
    const fx = makeProject();
    try {
      const orphan = mkdtempSync(join(scratchRoot(), "giwt-intake-orphan-"));
      fx.cleanup.push(orphan);
      initRepo(orphan);
      commitFile(orphan, "o1.txt", "o1\n", "o1");
      commitFile(orphan, "o2.txt", "o2\n", "o2");
      const bundle = bundlePath(fx, "diverged.bundle");
      fx.cleanup.push(bundle);
      git(orphan, ["bundle", "create", bundle, "master"]);
      capture();
      await placement(["intake", bundle, "--principal", "carol"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx)[0]!.reject_reason)).toContain("diverged");
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-"))).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });

  test("oversize: sparse cap+1 bundle rejected on size before verify", async () => {
    const fx = makeProject();
    try {
      const bundle = join(fx.root, "..", `giwt-intake-big-${process.pid}.bundle`);
      fx.cleanup.push(bundle);
      writeFileSync(bundle, "");
      truncateSync(bundle, INTAKE_CAP_BYTES + 1);
      capture();
      await placement(["intake", bundle, "--principal", "dave"], fx.config);
      expect(process.exitCode).toBe(1);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("exceeds cap");
      expect(String(recs[0]!.reject_reason)).toContain(String(INTAKE_CAP_BYTES + 1));
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("signature policy: require-without-sig rejects absent; garbage sig rejects failed", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "sig.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      await placement(["intake", bundle, "--require-signature"], fx.config);
      expect(process.exitCode).toBe(1);
      let rec = records(fx).at(-1)!;
      expect(rec.state).toBe("rejected");
      expect((rec.source as Record<string, unknown>).signature).toEqual({ status: "absent" });
      const garbage = join(fx.root, "..", `giwt-intake-sig-${process.pid}.asc`);
      fx.cleanup.push(garbage);
      writeFileSync(garbage, "not a signature\n");
      process.exitCode = 0;
      chunks = [];
      await placement(["intake", bundle, "--signature", garbage], fx.config);
      expect(process.exitCode).toBe(1);
      rec = records(fx).at(-1)!;
      expect(rec.state).toBe("rejected");
      expect(((rec.source as Record<string, unknown>).signature as Record<string, unknown>).status)
        .toBe("failed");
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
    } finally {
      cleanup(fx);
    }
  });

  test("usage errors: no bundle arg, unknown flag, nonexistent file — no record", async () => {
    const fx = makeProject();
    try {
      capture();
      await placement(["intake"], fx.config);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      await placement(["intake", "x.bundle", "--bogus"], fx.config);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      await placement(["intake", join(fx.root, "nope.bundle")], fx.config);
      expect(process.exitCode).toBe(1);
      expect(existsSync(join(fx.treeDir, ".incoming.jsonl"))).toBe(false);
      expect(captured()).toContain("usage: giwt placement intake");
    } finally {
      cleanup(fx);
    }
  });

  test("garbage bundle, multi-head, and missing signature file all reject", async () => {
    const fx = makeProject();
    try {
      const garbage = join(fx.root, "..", "giwt-intake-garbage-" + process.pid + ".bundle");
      fx.cleanup.push(garbage);
      writeFileSync(garbage, "not a bundle\n");
      capture();
      await placement(["intake", garbage, "--principal", "eve"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(records(fx).at(-1)!.state).toBe("rejected");

      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      git(contrib, ["branch", "other"]);
      const multi = bundlePath(fx, "multi.bundle");
      fx.cleanup.push(multi);
      git(contrib, ["bundle", "create", multi, "feature", "other"]);
      process.exitCode = 0;
      await placement(["intake", multi, "--principal", "eve"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain("multiple heads");
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");

      const good = bundlePath(fx, "good.bundle");
      fx.cleanup.push(good);
      git(contrib, ["bundle", "create", good, "feature"]);
      process.exitCode = 0;
      const missingSig = join(fx.root, "..", "giwt-intake-missing-" + process.pid + ".asc");
      await placement(["intake", good, "--signature", missingSig], fx.config);
      expect(process.exitCode).toBe(1);
      const rec = records(fx).at(-1)!;
      expect(String(rec.reject_reason)).toContain("signature file not found");
      expect(((rec.source as Record<string, unknown>).signature as Record<string, unknown>).status)
        .toBe("failed");
    } finally {
      cleanup(fx);
    }
  });

  test("branch collision, existing worktree path, and missing base ref reject with rollback", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      const head = commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "collide.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      git(fx.root, ["branch", "incoming/alice-" + head.slice(0, 7), fx.baseSha]);
      await placement(["intake", bundle, "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain("different head");

      mkdirSync(join(fx.treeDir, "incoming-bob-" + head.slice(0, 7)), { recursive: true });
      process.exitCode = 0;
      await placement(["intake", bundle, "--principal", "bob"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain("worktree path already exists");
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/bob-");

      const noBase: WorktreeConfig = {
        ...fx.config,
        settings: {
          ...fx.config.settings,
          branches: { protected: ["master"], root: "no-such-root" },
        },
      };
      process.exitCode = 0;
      await placement(["intake", bundle, "--principal", "carol"], noBase);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain(
        "base ref 'no-such-root' not found",
      );
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/carol-");
    } finally {
      cleanup(fx);
    }
  });

  test("ledger lock busy: provenance append fails loud, no record", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      const head = commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "lock.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      mkdirSync(join(fx.treeDir, ".ledger.lock"));
      capture();
      await placement(["intake", bundle, "--principal", "dave"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(records(fx)).toEqual([]);
      expect(existsSync(join(fx.treeDir, "incoming-dave-" + head.slice(0, 7), ".git"))).toBe(true);
    } finally {
      cleanup(fx);
    }
  });

  test("placement variants: repo-tree and absolute treeDirs classify", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "place.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      const inRepo: WorktreeConfig = { ...fx.config, treeDir: join(fx.root, "tree") };
      capture();
      await placement(["intake", bundle, "--principal", "alice"], inRepo);
      expect(process.exitCode ?? 0).toBe(0);
      const recs1 = readFileSync(join(inRepo.treeDir, ".incoming.jsonl"), "utf8").trim().split("\n")
        .map((l) => JSON.parse(l));
      expect((recs1[0].target as Record<string, unknown>).placement).toBe("repo-tree");

      const fx2 = makeProject();
      fx.cleanup.push(...fx2.cleanup);
      const contrib2 = makeContributor(fx2);
      commitFile(contrib2, "c.txt", "c\n", "c3");
      const bundle2 = bundlePath(fx2, "place2.bundle");
      fx.cleanup.push(bundle2);
      git(contrib2, ["bundle", "create", bundle2, "feature"]);
      const absTree = join(scratchRoot(), "giwt-intake-abs-" + process.pid, "deep", "trees");
      fx.cleanup.push(join(scratchRoot(), "giwt-intake-abs-" + process.pid));
      const absCfg: WorktreeConfig = { ...fx2.config, treeDir: absTree };
      process.exitCode = 0;
      await placement(["intake", bundle2, "--principal", "alice"], absCfg);
      expect(process.exitCode ?? 0).toBe(0);
      const recs2 = readFileSync(join(absTree, ".incoming.jsonl"), "utf8").trim().split("\n")
        .map((l) => JSON.parse(l));
      expect((recs2[0].target as Record<string, unknown>).placement).toBe("absolute");
    } finally {
      cleanup(fx);
    }
  });

  test("gpg signature success: verified status recorded with signer", async () => {
    const fx = makeProject();
    const gnupg = mkdtempSync(join(scratchRoot(), "giwt-intake-gnupg-"));
    fx.cleanup.push(gnupg);
    const prevHome = process.env.GNUPGHOME;
    try {
      process.env.GNUPGHOME = gnupg;
      const gpg = (args: string[]) => {
        const r = Bun.spawnSync(["gpg", "--batch", "--yes", ...args], {
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env },
        });
        if (r.exitCode !== 0) throw new Error("gpg failed: " + r.stderr.toString());
      };
      gpg([
        "--pinentry-mode",
        "loopback",
        "--passphrase",
        "",
        "--quick-gen-key",
        "Alice <alice@localhost>",
        "ed25519",
        "sign",
        "never",
      ]);
      const contrib = makeContributor(fx);
      commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "signed.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      const sigPath = bundle + ".asc";
      fx.cleanup.push(sigPath);
      gpg([
        "--pinentry-mode",
        "loopback",
        "--passphrase",
        "",
        "--detach-sign",
        "--output",
        sigPath,
        bundle,
      ]);
      capture();
      await placement(
        ["intake", bundle, "--principal", "alice", "--signature", sigPath],
        fx.config,
      );
      expect(process.exitCode ?? 0).toBe(0);
      const sig = (records(fx)[0]!.source as Record<string, unknown>).signature as Record<
        string,
        unknown
      >;
      expect(sig.status).toBe("verified");
      expect(String(sig.signer)).toContain("Alice");
      expect(typeof sig.key_id).toBe("string");
    } finally {
      if (prevHome === undefined) delete process.env.GNUPGHOME;
      else process.env.GNUPGHOME = prevHome;
      Bun.spawnSync(["gpgconf", "--kill", "agent"], { env: { ...process.env, GNUPGHOME: gnupg } });
      cleanup(fx);
    }
  });

  test("dotdot tree entry (via mktree): rejected by path audit", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      writeFileSync(join(contrib, "payload.txt"), "x\n");
      const blob = git(contrib, ["hash-object", "-w", "payload.txt"]);
      // git mktree accepts a literal ".." entry name — a crafted tree the
      // path audit must refuse (fsck alone does not object to it).
      const proc = Bun.spawnSync(["git", "-C", contrib, "mktree"], {
        stdin: new Blob(["100644 blob " + blob + "\t..\n"]),
        stdout: "pipe",
        stderr: "pipe",
        env: isolatedGitEnv(),
      });
      expect(proc.exitCode).toBe(0);
      const tree = proc.stdout.toString().trim();
      const commit = git(contrib, ["commit-tree", tree, "-p", "HEAD", "-m", "evil tree"]);
      git(contrib, ["update-ref", "refs/heads/feature", commit]);
      const bundle = bundlePath(fx, "dotdot.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      capture();
      await placement(["intake", bundle, "--principal", "mallory"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      const rec = records(fx)[0]!;
      expect(rec.state).toBe("rejected");
      // fsck --strict catches hasDotdot before the path audit sees the tree;
      // the audit `..` check stays as defense-in-depth behind it.
      expect(String(rec.reject_reason)).toContain("fsck failed");
      expect(String(rec.reject_reason)).toContain("hasDotdot");
      expect((rec.verification as Record<string, unknown>).fsck).toBe("failed");
    } finally {
      cleanup(fx);
    }
  });

  test("project fetch D/F conflict: rejected, no incoming ref created", async () => {
    const fx = makeProject();
    try {
      const contrib = makeContributor(fx);
      const head = commitFile(contrib, "c.txt", "c\n", "c3");
      const bundle = bundlePath(fx, "dfconflict.bundle");
      fx.cleanup.push(bundle);
      git(contrib, ["bundle", "create", bundle, "feature"]);
      // A live branch literally named "incoming" makes refs/heads/incoming/*
      // uncreatable (D/F conflict) — scratch verify still passes, the
      // project fetch is what fails.
      git(fx.root, ["branch", "incoming", fx.baseSha]);
      capture();
      await placement(["intake", bundle, "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain("fetch into project failed");
      expect(incomingRefs(fx.root)).not.toContain("incoming/alice-" + head.slice(0, 7));
      expect(readdirSync(fx.treeDir).filter((n) => n.startsWith("incoming-"))).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });

  test("lock busy on reject: provenance append also fails, still exit 1", async () => {
    const fx = makeProject();
    try {
      const garbage = join(fx.root, "..", "giwt-intake-lockrej-" + process.pid + ".bundle");
      fx.cleanup.push(garbage);
      writeFileSync(garbage, "not a bundle\n");
      mkdirSync(join(fx.treeDir, ".ledger.lock"));
      capture();
      await placement(["intake", garbage, "--principal", "eve"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("provenance append also failed");
      expect(records(fx)).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });
});
