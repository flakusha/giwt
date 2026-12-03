// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Push awareness for the intercom event stream: `giwt intercom watch`.
 *
 * A directory watcher (inotify on Linux) signals appends; no polling loop.
 * Bytes are drained from a byte offset, so repeated watcher events for one
 * append cannot duplicate output, and a torn tail is held as a Buffer until
 * the next drain completes its line. Compaction (rename + shorter file)
 * resets the tail instead of reading from a vanished offset.
 */

import { closeSync, openSync, readSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { parseEvent } from "./backend-jsonl";
import { EVENTS_FILE } from "./store";
import type { IntercomEvent } from "./types";

const CHUNK_BYTES = 64 * 1024;

/** Resumable read position: absolute byte offset plus an incomplete line. */
export interface TailState {
  offset: number;
  pending: Buffer;
}

export interface DrainEventsOptions {
  path: string;
  state: TailState;
  onEvent: (event: IntercomEvent) => void;
}

/**
 * Drain every complete line appended since `state.offset`, calling
 * `onEvent` for each parseable envelope. Malformed/torn lines are skipped
 * (the backend reader applies the same policy); an incomplete tail stays
 * in `state.pending` for the next drain.
 */
export function drainAppendedEvents({ path, state, onEvent }: DrainEventsOptions): void {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return; // no stream yet
  }
  if (size < state.offset) {
    // Compaction replaced the stream (or it was truncated): restart the tail.
    state.offset = 0;
    state.pending = Buffer.alloc(0);
  }
  if (size === state.offset) return;
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return;
  }
  const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
  try {
    for (;;) {
      const read = readSync(fd, chunk, 0, CHUNK_BYTES, state.offset);
      if (read <= 0) break;
      state.offset += read;
      state.pending = Buffer.concat([state.pending, chunk.subarray(0, read)]);
      let newline = state.pending.indexOf(0x0a);
      while (newline >= 0) {
        const line = state.pending.subarray(0, newline).toString("utf8");
        state.pending = state.pending.subarray(newline + 1);
        const event = parseEvent(line);
        if (event !== null) onEvent(event);
        newline = state.pending.indexOf(0x0a);
      }
    }
  } finally {
    closeSync(fd);
  }
}

/** Minimal closeable watcher shape — `fs.watch` and test seams both fit. */
export interface CloseableWatcher {
  close: () => void;
}

export interface WatchOptions {
  storeDir: string;
  /** Stop after this many ms; absent = watch until a signal. */
  timeoutMs?: number;
  onEvent: (event: IntercomEvent) => void;
  /** Test seam; defaults to `fs.watch` on the store directory. */
  watcher?: (dir: string, onChange: () => void) => CloseableWatcher;
}

/**
 * Tail new claim/done events until the timeout or SIGINT/SIGTERM. The
 * watcher, timer, and signal listeners are always released before resolve,
 * so a bounded watch never leaks a handle into the test suite.
 */
export async function runWatch(opts: WatchOptions): Promise<void> {
  if (
    opts.timeoutMs !== undefined && (!Number.isInteger(opts.timeoutMs) || opts.timeoutMs < 0)
  ) {
    throw new Error(`intercom watch: --timeout must be an integer >= 0 (got ${opts.timeoutMs})`);
  }
  const path = join(opts.storeDir, EVENTS_FILE);
  const state: TailState = { offset: 0, pending: Buffer.alloc(0) };
  try {
    state.offset = statSync(path).size;
  } catch {
    /* no stream yet — start at 0 */
  }

  const { promise, resolve } = Promise.withResolvers<void>();
  const onChange = (): void => {
    drainAppendedEvents({
      path,
      state,
      onEvent: (event) => {
        if (event.type === "claim" || event.type === "done") opts.onEvent(event);
      },
    });
  };
  const watcher = opts.watcher !== undefined
    ? opts.watcher(opts.storeDir, onChange)
    : watch(opts.storeDir, (_type, name) => {
      if (name === null || String(name) === EVENTS_FILE) onChange();
    });

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    watcher.close();
    resolve();
  };
  const onSignal = stop;
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    // Cover the gap between the initial stat and watcher installation.
    onChange();
    if (opts.timeoutMs === 0) stop();
    else if (opts.timeoutMs !== undefined) timer = setTimeout(stop, opts.timeoutMs);
    await promise;
  } finally {
    stop();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
