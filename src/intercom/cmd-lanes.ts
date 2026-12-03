// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt intercom claim` / `giwt intercom done` — the mutating lane
 * operations. Both append an envelope event to the stream after their
 * file-level effect (claim file first — the kernel arbitrates the claim;
 * event second — history records what happened). The actor is --owner,
 * else GIWT_AGENT ?? `host:pid` (ledger convention).
 */

import { retryOnConflict } from "./claim-retry";
import { checkLaneName, claimLane, hasClaim, writeFixed } from "./claims";
import { agentIdentity } from "./ids";
import { resolveExistingStore } from "./store";
import type { IntercomBackendImpl } from "./types";

export interface ClaimResult {
  lane: string;
  owner: string;
  claimPath: string;
}

export interface ClaimOptions {
  repoRoot: string;
  backend: IntercomBackendImpl;
  lane: string;
  owner?: string;
  scope?: string;
  waitMs?: number;
  onWait?: () => void;
}

/** Claim a lane in the project store (throws when already claimed). */
export function runClaim({
  repoRoot,
  backend,
  lane: laneName,
  owner,
  scope,
  waitMs,
  onWait,
}: ClaimOptions): ClaimResult {
  const lane = checkLaneName(laneName);
  const { storeDir } = resolveExistingStore(repoRoot);
  const actor = owner ?? agentIdentity();
  const claimPath = retryOnConflict({
    attempt: () =>
      claimLane({ storeDir, lane, owner: actor, ...(scope !== undefined ? { scope } : {}) }),
    waitMs: waitMs ?? 0,
    ...(onWait !== undefined ? { onWait } : {}),
  });
  backend.appendEvent(storeDir, {
    actor,
    type: "claim",
    lane,
    refs: [],
    body: scope ?? "",
  });
  return { lane, owner: actor, claimPath };
}

export interface DoneResult {
  lane: string;
  fixedPath: string;
  wasClaimed: boolean;
}

/**
 * Record completion for a lane. Allowed without a live claim (the field
 * data shows FIXED-without-LANE is common — renamed lanes, implicit
 * assignment); the event notes the orphan so `ls` can pair stems later.
 */
export interface DoneOptions {
  repoRoot: string;
  backend: IntercomBackendImpl;
  lane: string;
  owner?: string;
  note?: string;
  detailPath?: string;
}

export function runDone({
  repoRoot,
  backend,
  lane: laneName,
  owner,
  note,
  detailPath,
}: DoneOptions): DoneResult {
  const lane = checkLaneName(laneName);
  const { storeDir } = resolveExistingStore(repoRoot);
  const wasClaimed = hasClaim(storeDir, lane);
  const actor = owner ?? agentIdentity();
  const fixedPath = writeFixed({
    storeDir,
    lane,
    owner: actor,
    ...(note !== undefined ? { note } : {}),
    ...(detailPath !== undefined ? { detailPath } : {}),
  });
  backend.appendEvent(storeDir, {
    actor,
    type: "done",
    lane,
    refs: [],
    body: note ?? "",
  });
  return { lane, fixedPath, wasClaimed };
}
