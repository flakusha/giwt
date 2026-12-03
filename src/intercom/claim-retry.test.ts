// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { describe, expect, it } from "bun:test";
import { isClaimConflict, retryOnConflict } from "./claim-retry";

const conflict = (): Error => new Error("intercom: lane 'X' is already claimed (LANE-X.md)");

describe("retryOnConflict", () => {
  it("returns immediately when the first attempt wins", () => {
    let calls = 0;
    const result = retryOnConflict({
      attempt: () => {
        calls++;
        return "ok";
      },
      waitMs: 100,
      sleep: () => {
        throw new Error("must not sleep");
      },
    });
    expect(result).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries conflicts until success with bounded jitter", () => {
    let calls = 0;
    let elapsed = 0;
    let waits = 0;
    const result = retryOnConflict({
      attempt: () => {
        if (++calls < 3) throw conflict();
        return "ok";
      },
      waitMs: 100,
      sleep: (ms) => {
        elapsed += ms;
      },
      jitter: () => 10,
      now: () => elapsed,
      onWait: () => {
        waits++;
      },
    });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(elapsed).toBe(20);
    expect(waits).toBe(1);
  });

  it("rethrows after the budget expires", () => {
    let calls = 0;
    let elapsed = 0;
    expect(() =>
      retryOnConflict({
        attempt: () => {
          calls++;
          throw conflict();
        },
        waitMs: 50,
        sleep: (ms) => {
          elapsed += ms;
        },
        jitter: () => 25,
        now: () => elapsed,
      })
    ).toThrow("already claimed");
    expect(calls).toBe(3);
  });

  it("never retries a non-conflict error, and wait=0 fails on first conflict", () => {
    let calls = 0;
    expect(() =>
      retryOnConflict({
        attempt: () => {
          calls++;
          throw new Error("disk on fire");
        },
        waitMs: 500,
        sleep: () => {
          throw new Error("must not sleep");
        },
      })
    ).toThrow("disk on fire");
    expect(calls).toBe(1);
    expect(() =>
      retryOnConflict({
        attempt: () => {
          throw conflict();
        },
        waitMs: 0,
      })
    ).toThrow("already claimed");
    expect(isClaimConflict(conflict())).toBe(true);
    expect(isClaimConflict(new Error("other"))).toBe(false);
  });
});
