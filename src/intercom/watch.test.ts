// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { appendFileSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWatchArgs, streamStoreEvents } from "./cmd-watch";
import { drainAppendedEvents, runWatch, type TailState } from "./watch";

const line = (type: string, lane: string): string =>
  `${
    JSON.stringify({
      v: 1,
      ts: "2026-12-03T00:00:00Z",
      seq: 1,
      actor: "tester",
      type,
      lane,
      refs: [],
      body: "",
    })
  }\n`;

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "giwt-watch-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function fresh(): TailState {
  return { offset: 0, pending: Buffer.alloc(0) };
}

describe("drainAppendedEvents", () => {
  it("emits each new line once and holds a torn tail for the next drain", () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, line("claim", "A") + line("done", "B"));
    const state = fresh();
    const seen: string[] = [];
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual(["A", "B"]);

    const full = line("done", "C");
    appendFileSync(path, full.slice(0, 20));
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual(["A", "B"]);
    appendFileSync(path, full.slice(20));
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual(["A", "B", "C"]);
  });

  it("skips malformed lines and restarts after compaction truncation", () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, `garbage\n${line("note", "N")}${line("done", "D")}`);
    const state = fresh();
    const seen: string[] = [];
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual(["N", "D"]);
    writeFileSync(path, line("claim", "Z"));
    drainAppendedEvents({ path: path, state: state, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual(["N", "D", "Z"]);
  });

  it("ignores an unreadable stream file", () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, line("claim", "A"));
    chmodSync(path, 0);
    try {
      drainAppendedEvents({
        path: path,
        state: fresh(),
        onEvent: () => {
          throw new Error("no events expected");
        },
      });
    } finally {
      chmodSync(path, 0o600);
    }
  });
});

describe("runWatch", () => {
  it("streams claim/done only and closes the watcher on timeout", async () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, "");
    let notify: (() => void) | undefined;
    let closed = false;
    const seen: string[] = [];
    const watching = runWatch({
      storeDir: dir,
      timeoutMs: 2000,
      onEvent: (event) => seen.push(event.lane),
      watcher: (_storeDir, onChange) => {
        notify = onChange;
        return {
          close: () => {
            closed = true;
          },
        };
      },
    });
    appendFileSync(path, `${line("note", "N")}${line("claim", "A")}${line("done", "B")}`);
    expect(notify).toBeDefined();
    notify?.();
    await watching;
    expect(seen).toEqual(["A", "B"]);
    expect(closed).toBe(true);
  });

  it("picks up appends through a real directory watcher", async () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, "");
    const seen: string[] = [];
    const producer = setTimeout(() => appendFileSync(path, line("claim", "LIVE")), 30);
    try {
      await runWatch({
        storeDir: dir,
        timeoutMs: 500,
        onEvent: (event) => seen.push(event.lane),
      });
    } finally {
      clearTimeout(producer);
    }
    expect(seen).toEqual(["LIVE"]);
  });

  it("rejects a negative timeout", async () => {
    await expect(runWatch({ storeDir: dir, timeoutMs: -1, onEvent: () => {} })).rejects.toThrow(
      "--timeout",
    );
  });

  it("starts at zero when the stream does not exist yet", async () => {
    const seen: string[] = [];
    await runWatch({ storeDir: dir, timeoutMs: 0, onEvent: (event) => seen.push(event.lane) });
    expect(seen).toEqual([]);
  });
});

describe("parseWatchArgs", () => {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  it("accepts both timeout spellings and rejects unknown flags", () => {
    expect(parseWatchArgs(["--timeout", "50"], fail).timeoutMs).toBe(50);
    expect(parseWatchArgs(["--timeout=75"], fail).timeoutMs).toBe(75);
    expect(() => parseWatchArgs(["--timeout", "-1"], fail)).toThrow("--timeout");
    expect(() => parseWatchArgs(["--bogus"], fail)).toThrow("unknown watch flag");
  });
});

describe("streamStoreEvents", () => {
  it("renders live claim/done events and ignores an absent stream file", async () => {
    const path = join(dir, "events.jsonl");
    writeFileSync(path, "");
    expect(() =>
      drainAppendedEvents({
        path: join(dir, "missing.jsonl"),
        state: fresh(),
        onEvent: () => {
          throw new Error("no events expected");
        },
      })
    ).not.toThrow();
    const chunks: string[] = [];
    const spy = spyOn(process.stdout, "write").mockImplementation(
      ((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      }) as never,
    );
    try {
      const producer = setTimeout(
        () => appendFileSync(path, `${line("claim", "L1")}${line("done", "L2")}`),
        30,
      );
      try {
        await streamStoreEvents(dir, 300);
      } finally {
        clearTimeout(producer);
      }
    } finally {
      spy.mockRestore();
    }
    expect(chunks.join("")).toContain("claim L1");
    expect(chunks.join("")).toContain("done L2");
  });
});
