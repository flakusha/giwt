// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** `giwt placement intake --remote <name-or-url> <ref>` — fetch vector. */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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
import { redactRemoteUri } from "./placement-intake-fetch";
import { defaultPrincipal, findFetchReceivedId } from "./placement-intake-fetch-util";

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
  const root = mkdtempSync(join(scratchRoot(), "giwt-fetch-proj-"));
  initRepo(root);
  commitFile(root, "a.txt", "a\n", "c1");
  const baseSha = commitFile(root, "b.txt", "b\n", "c2");
  const treeDir = mkdtempSync(join(scratchRoot(), "giwt-fetch-tree-"));
  const config: WorktreeConfig = {
    repoRoot: root,
    worktreeRoot: root,
    treeDir,
    settings: { ...DEFAULT_SETTINGS, branches: { protected: ["master"], root: "master" } },
  };
  return { root, treeDir, config, baseSha, cleanup: [root, treeDir] };
}

/** Publisher cloned from project on `feature`, published to a local bare repo. */
function makeBareRemote(fx: Fixture): { bare: string; head: string; publisher: string; } {
  const publisher = mkdtempSync(join(scratchRoot(), "giwt-fetch-pub-"));
  fx.cleanup.push(publisher);
  git(fx.root, ["clone", "-q", fx.root, publisher]);
  git(publisher, ["config", "user.email", "alice@localhost"]);
  git(publisher, ["config", "user.name", "alice"]);
  git(publisher, ["config", "commit.gpgsign", "false"]);
  git(publisher, ["checkout", "-q", "-b", "feature"]);
  const head = commitFile(publisher, "c.txt", "c\n", "c3");
  const bare = mkdtempSync(join(scratchRoot(), "giwt-fetch-bare-")) + ".git";
  fx.cleanup.push(bare);
  git(publisher, ["clone", "-q", "--bare", publisher, bare]);
  return { bare, head, publisher };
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

describe("placement intake --remote", () => {
  test("redactRemoteUri: userinfo+query stripped, ssh/scp/path unchanged", () => {
    expect(redactRemoteUri("https://user:secret@host.example/repo.git?token=x#frag"))
      .toBe("https://host.example/repo.git");
    expect(redactRemoteUri("ssh://git@host.example:2222/repo.git")).toBe(
      "ssh://host.example:2222/repo.git",
    );
    expect(redactRemoteUri("git@host.example:owner/repo.git")).toBe(
      "git@host.example:owner/repo.git",
    );
    expect(redactRemoteUri("file:///tmp/repo.git?x=1")).toBe("file:///tmp/repo.git");
    expect(redactRemoteUri("/tmp/repo.git")).toBe("/tmp/repo.git");
    expect(redactRemoteUri("")).toBe("");
    expect(redactRemoteUri("https://host.example")).toBe("https://host.example");
    expect(redactRemoteUri("https://user@host.example")).toBe("https://host.example");
  });

  test("util edges: defaultPrincipal fallbacks + idempotency scan miss", () => {
    expect(defaultPrincipal("x", "https://host.example", false)).toBe("host.example");
    expect(defaultPrincipal("x", "https://host.example/repo.git", false)).toBe("host.example");
    expect(defaultPrincipal("x", ".git", false)).toBe("unknown");
    expect(defaultPrincipal("x", "", false)).toBe("unknown");
    expect(defaultPrincipal("contrib", "https://host.example/r.git", true)).toBe("contrib");
    const dir = mkdtempSync(join(scratchRoot(), "giwt-fetch-util-"));
    try {
      const p = join(dir, ".incoming.jsonl");
      writeFileSync(
        p,
        "{malformed\n" + JSON.stringify({
          id: "inc_other",
          state: "worktree-created",
          source: { kind: "fetch", uri: "remote:https://other.example/r.git" },
          refs: { head: "a".repeat(40) },
        }) + "\n",
      );
      expect(findFetchReceivedId(p, "b".repeat(40), "remote:https://other.example/r.git"))
        .toBeNull();
      expect(findFetchReceivedId(join(dir, "absent.jsonl"), "b".repeat(40), "remote:x")).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("happy: bare-repo path as --remote lands worktree + one fetch record", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      capture();
      await placement(
        ["intake", "--remote", bare, "refs/heads/feature", "--principal", "alice"],
        fx.config,
      );
      expect(process.exitCode ?? 0).toBe(0);
      const branch = `incoming/alice-${head.slice(0, 7)}`;
      const wt = join(fx.treeDir, `incoming-alice-${head.slice(0, 7)}`);
      expect(existsSync(join(wt, ".git"))).toBe(true);
      expect(incomingRefs(fx.root)).toContain(`refs/heads/${branch}`);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      const rec = recs[0]!;
      expect(rec.state).toBe("worktree-created");
      const source = rec.source as Record<string, unknown>;
      expect(source.kind).toBe("fetch");
      expect(source.bundle_sha256).toBeNull();
      expect(source.uri).toBe(`remote:${bare}`);
      expect((source.signature as Record<string, unknown>).status).toBe("absent");
      const ver = rec.verification as Record<string, unknown>;
      expect(ver.bundle_verify).toBe("skipped");
      expect(ver.fsck).toBe("ok");
      expect(ver.path_audit).toBe("ok");
      const refs = rec.refs as Record<string, unknown>;
      expect(refs.head).toBe(head);
      expect(refs.base_sha).toBe(fx.baseSha);
      expect(refs.stale_by).toBe(0);
      const q = join(fx.treeDir, "incoming", rec.id as string, "fetch.json");
      const meta = JSON.parse(readFileSync(q, "utf8")) as Record<string, unknown>;
      expect(meta.remote).toBe(bare);
      expect(meta.head_sha).toBe(head);
      expect(captured()).toContain("placement intake");
    } finally {
      cleanup(fx);
    }
  });

  test("named remote: --remote contrib resolves via git remote get-url", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      git(fx.root, ["remote", "add", "contrib", bare]);
      capture();
      await placement(["intake", "--remote", "contrib", "feature"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const branch = `incoming/contrib-${head.slice(0, 7)}`;
      expect(incomingRefs(fx.root)).toContain(`refs/heads/${branch}`);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect((recs[0]!.source as Record<string, unknown>).uri).toBe(`remote:${bare}`);
      expect((recs[0]!.source as Record<string, unknown>).principal).toBe("contrib");
    } finally {
      cleanup(fx);
    }
  });

  test("HEAD ref lands", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      capture();
      await placement(["intake", "--remote", bare, "HEAD", "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(records(fx).length).toBe(1);
      expect((records(fx)[0]!.refs as Record<string, unknown>).head).toBe(head);
    } finally {
      cleanup(fx);
    }
  });

  test("idempotent: second intake same ref -> same id, one record", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      chunks = [];
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      expect(captured()).toContain("already received");
      expect(records(fx).length).toBe(1);
    } finally {
      cleanup(fx);
    }
  });

  test("symlink-escape tree -> reject pre-mutation, rejected record", async () => {
    const fx = makeProject();
    try {
      const { bare, publisher, head } = makeBareRemote(fx);
      symlinkSync("/etc/passwd", join(publisher, "evil-link"));
      git(publisher, ["add", "evil-link"]);
      git(publisher, ["commit", "-q", "-m", "evil"]);
      const evilHead = git(publisher, ["rev-parse", "HEAD"]);
      git(publisher, ["push", "-q", bare, "feature"]);
      expect(evilHead).not.toBe(head);
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect((recs[0]!.verification as Record<string, unknown>).path_audit).toBe("failed");
    } finally {
      cleanup(fx);
    }
  });

  test("diverged remote (unrelated root) -> reject + ref rollback absent", async () => {
    const fx = makeProject();
    try {
      const other = mkdtempSync(join(scratchRoot(), "giwt-fetch-other-"));
      fx.cleanup.push(other);
      initRepo(other);
      const otherHead = commitFile(other, "z.txt", "z\n", "unrelated");
      const bare = mkdtempSync(join(scratchRoot(), "giwt-fetch-bare-")) + ".git";
      fx.cleanup.push(bare);
      git(other, ["clone", "-q", "--bare", other, bare]);
      capture();
      await placement(["intake", "--remote", bare, "master", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain(`incoming/alice-${otherHead.slice(0, 7)}`);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("diverged");
    } finally {
      cleanup(fx);
    }
  });

  test("stale base (behind root by 2) -> lands stale_by=2", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      commitFile(fx.root, "d.txt", "d\n", "c4");
      commitFile(fx.root, "e.txt", "e\n", "c5");
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode ?? 0).toBe(0);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect((recs[0]!.refs as Record<string, unknown>).stale_by).toBe(2);
      expect((recs[0]!.refs as Record<string, unknown>).base_sha).toBe(fx.baseSha);
    } finally {
      cleanup(fx);
    }
  });

  test("worktree path exists -> reject + ref rollback absent", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      mkdirSync(join(fx.treeDir, `incoming-alice-${head.slice(0, 7)}`), { recursive: true });
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      expect(records(fx)[0]!.state).toBe("rejected");
    } finally {
      cleanup(fx);
    }
  });

  test("unreachable path / nonexistent ref -> exit 1, no record", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      capture();
      await placement(
        ["intake", "--remote", "/nonexistent/giwt-fetch-xyz.git", "feature"],
        fx.config,
      );
      expect(process.exitCode).toBe(1);
      expect(records(fx).length).toBe(0);
      process.exitCode = 0;
      await placement(["intake", "--remote", bare, "no-such-branch"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(records(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("usage: --remote without value/ref -> exit 1, no record", async () => {
    const fx = makeProject();
    try {
      capture();
      await placement(["intake", "--remote"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("usage: giwt placement intake");
      process.exitCode = 0;
      await placement(["intake", "--remote", "/tmp/x.git"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(records(fx).length).toBe(0);
    } finally {
      cleanup(fx);
    }
  });

  test("existing branch different head: rejected, branch untouched", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      const branch = `incoming/alice-${head.slice(0, 7)}`;
      git(fx.root, ["update-ref", `refs/heads/${branch}`, fx.baseSha]);
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(git(fx.root, ["rev-parse", `refs/heads/${branch}`])).toBe(fx.baseSha);
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("already exists with a different head");
    } finally {
      cleanup(fx);
    }
  });

  test("existing branch different head + lock busy: reject append also fails loud", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      git(fx.root, ["update-ref", `refs/heads/incoming/alice-${head.slice(0, 7)}`, fx.baseSha]);
      mkdirSync(join(fx.treeDir, ".ledger.lock"));
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("provenance append also failed");
      expect(records(fx)).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });

  test("missing root ref: reject + created ref rolled back", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      const cfg: WorktreeConfig = {
        ...fx.config,
        settings: {
          ...fx.config.settings,
          branches: { protected: ["master"], root: "no-such-root" },
        },
      };
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], cfg);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect(String(recs[0]!.reject_reason)).toContain("no-such-root");
      expect(String(recs[0]!.reject_reason)).toContain("not found in project repo");
    } finally {
      cleanup(fx);
    }
  });

  test("ledger lock busy: worktree created but provenance append fails loud", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      mkdirSync(join(fx.treeDir, ".ledger.lock"));
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("provenance append failed");
      expect(records(fx)).toEqual([]);
      expect(existsSync(join(fx.treeDir, `incoming-alice-${head.slice(0, 7)}`, ".git"))).toBe(true);
    } finally {
      cleanup(fx);
    }
  });

  test("unsafe refname: exit 1 before quarantine, no record", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      capture();
      await placement(["intake", "--remote", bare, "refs/heads/bad..name"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(captured()).toContain("unsafe refname");
      expect(records(fx)).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });

  test("project fetch D/F conflict: rejected, no incoming branch ref", async () => {
    const fx = makeProject();
    try {
      const { bare, head } = makeBareRemote(fx);
      git(fx.root, ["branch", "incoming", fx.baseSha]);
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(String(records(fx).at(-1)!.reject_reason)).toContain("fetch into project failed");
      expect(incomingRefs(fx.root)).not.toContain(`incoming/alice-${head.slice(0, 7)}`);
    } finally {
      cleanup(fx);
    }
  });

  test("placement variants: repo-tree and absolute treeDirs classify", async () => {
    const fx = makeProject();
    try {
      const { bare } = makeBareRemote(fx);
      const inRepo: WorktreeConfig = { ...fx.config, treeDir: join(fx.root, "tree") };
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], inRepo);
      expect(process.exitCode ?? 0).toBe(0);
      const recs1 = readFileSync(join(inRepo.treeDir, ".incoming.jsonl"), "utf8").trim().split("\n")
        .map((l) => JSON.parse(l));
      expect((recs1[0]!.target as Record<string, unknown>).placement).toBe("repo-tree");
      const fx2 = makeProject();
      fx.cleanup.push(...fx2.cleanup);
      const remote2 = makeBareRemote(fx2);
      const absRoot = join(
        scratchRoot(),
        `giwt-fetch-abs-${process.pid}-${Math.random().toString(36).slice(2)}`,
      );
      fx.cleanup.push(absRoot);
      const absTree = join(absRoot, "deep", "trees");
      const absCfg: WorktreeConfig = { ...fx2.config, treeDir: absTree };
      process.exitCode = 0;
      await placement(
        ["intake", "--remote", remote2.bare, "feature", "--principal", "alice"],
        absCfg,
      );
      expect(process.exitCode ?? 0).toBe(0);
      const recs2 = readFileSync(join(absTree, ".incoming.jsonl"), "utf8").trim().split("\n").map((
        l,
      ) => JSON.parse(l));
      expect((recs2[0]!.target as Record<string, unknown>).placement).toBe("absolute");
    } finally {
      cleanup(fx);
    }
  });

  test("fsck failure: duplicate tree entries (via mktree) rejected", async () => {
    const fx = makeProject();
    try {
      const { bare, publisher } = makeBareRemote(fx);
      writeFileSync(join(publisher, "payload.txt"), "x\n");
      const blob = git(publisher, ["hash-object", "-w", "payload.txt"]);
      const proc = Bun.spawnSync(["git", "-C", publisher, "mktree"], {
        stdin: new Blob([`100644 blob ${blob}\tdup.txt\n100644 blob ${blob}\tdup.txt\n`]),
        stdout: "pipe",
        stderr: "pipe",
        env: isolatedGitEnv(),
      });
      expect(proc.exitCode).toBe(0);
      const tree = proc.stdout.toString().trim();
      const commit = git(publisher, ["commit-tree", tree, "-p", "HEAD", "-m", "dup tree"]);
      git(publisher, ["update-ref", "refs/heads/feature", commit]);
      git(publisher, ["push", "-q", bare, "feature"]);
      capture();
      await placement(["intake", "--remote", bare, "feature", "--principal", "alice"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(incomingRefs(fx.root)).not.toContain("refs/heads/incoming/");
      const recs = records(fx);
      expect(recs.length).toBe(1);
      expect(recs[0]!.state).toBe("rejected");
      expect((recs[0]!.verification as Record<string, unknown>).fsck).toBe("failed");
      expect(String(recs[0]!.reject_reason)).toContain("fsck failed");
    } finally {
      cleanup(fx);
    }
  });

  test("non-commit ref: head cannot resolve to a commit, no record", async () => {
    const fx = makeProject();
    try {
      const { bare, publisher } = makeBareRemote(fx);
      writeFileSync(join(publisher, "payload.txt"), "y\n");
      const blob = git(publisher, ["hash-object", "-w", "payload.txt"]);
      git(publisher, ["update-ref", "refs/tags/blobtag", blob]);
      git(publisher, ["push", "-q", bare, "refs/tags/blobtag"]);
      capture();
      await placement(["intake", "--remote", bare, "refs/tags/blobtag"], fx.config);
      expect(process.exitCode).toBe(1);
      expect(records(fx)).toEqual([]);
    } finally {
      cleanup(fx);
    }
  });
});
