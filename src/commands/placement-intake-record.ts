// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * Provenance record for `giwt placement intake`: the `.incoming.jsonl`
 * shape (trimmed bundle-kind §2.2), idempotent-receive lookup by bundle
 * SHA-256, and lock-guarded append (strict ledger lock, fsync'd).
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { tryAcquireLedgerLock } from "../utils/ledger-lock";
import { log } from "../utils/output";

export interface IntakeRecord {
  v: 1;
  id: string;
  received_at: string;
  received_by: string;
  source: {
    kind: "bundle" | "fetch" | "patch-series";
    principal: string;
    machine: string;
    uri: string;
    bundle_sha256: string | null;
    /** Patch-series vector only: sha256 over concatenated per-patch sha256 hexes. */
    series_sha256?: string;
    signature: { status: string; signer?: string; key_id?: string; };
  };
  refs: {
    head: string | null;
    head_ref: string | null;
    base_ref: string;
    base_sha: string | null;
    stale_by: number | null;
  };
  verification: {
    bundle_verify: string;
    fsck: string;
    path_audit: string;
    size_bytes: number;
    /** Patch-series vector only: tree sha of the applied series. */
    applied_tree?: string;
  };
  target?: { branch: string; worktree_path: string; placement: string; };
  state: string;
  reject_reason: string | null;
}

export function incomingRecordPath(ledgerDir: string): string {
  return join(ledgerDir, ".incoming.jsonl");
}

/** Existing successful record id for identical bundle bytes (idempotent receive);
 *  rejected records do not short-circuit — a retry re-verifies. */
export function findReceivedId(recordPath: string, sha: string): string | null {
  if (!existsSync(recordPath)) return null;
  for (const line of readFileSync(recordPath, "utf8").split("\n")) {
    try {
      const rec = JSON.parse(line) as {
        id?: string;
        state?: string;
        source?: { bundle_sha256?: string | null; series_sha256?: string; };
      };
      if (
        rec.state === "worktree-created"
        && (rec.source?.bundle_sha256 === sha || rec.source?.series_sha256 === sha)
        && rec.id
      ) {
        return rec.id;
      }
    } catch { /* skip malformed line */ }
  }
  return null;
}

/** Append one record under the strict ledger lock; false = lock busy (loud). */
export function appendIntakeRecord(
  { record, ledgerDir, recordPath }: {
    record: IntakeRecord;
    ledgerDir: string;
    recordPath: string;
  },
): boolean {
  mkdirSync(ledgerDir, { recursive: true });
  const release = tryAcquireLedgerLock(ledgerDir);
  if (release === null) {
    log("error", "placement intake: ledger lock busy — refusing to bypass");
    return false;
  }
  try {
    const fd = openSync(recordPath, "a");
    try {
      writeSync(fd, `${JSON.stringify(record)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return true;
  } finally {
    release();
  }
}
