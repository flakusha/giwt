// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { basename, resolve } from "path";
import { readIndexStore } from "../../tickets/index-store";
import type { IndexEntry } from "../../tickets/sync-ticket";
import { extidForHash, resolveExtid } from "../resolver";

const ISSUE_HASH_RE = /^[0-9a-f]{7,}$/;

/** Parse a checkout's ticket index (`.plan/tickets/index.json`). A missing
 * index yields `{}` (worktrees carry none); a corrupt one throws with the
 * path named — repo convention for input errors. */
export function readTicketIndex(
  checkoutRoot: string,
  ticketsPath: string,
): Record<string, IndexEntry> {
  // Missing index degrades to an empty one: worktrees no longer carry a
  // per-branch index (it is regenerated post-merge on the target branch),
  // so lookups proceed on .md-only data. The seam rejects corrupt indexes,
  // hand-edited legacy indexes, and checksum-mismatched shards.
  return readIndexStore(resolve(checkoutRoot, ticketsPath)) as Record<string, IndexEntry>;
}

interface LookupTicketOpts {
  index: Record<string, IndexEntry>;
  input: string;
  registryRoot?: string;
}

/** Resolve a `name|extid` operand against a parsed index: exact key match
 * (case-insensitive) first, then the `.md` basename of the entry's
 * `source` so `copy` accepts the plain file-name form.
 *
 * `registryRoot` enables the hash fallback (BUG-ticket-id-inputs-): a
 * pasted git-issue hash resolves to its title extid via the shared
 * registry walk, then re-runs the same two index passes. */
export function lookupTicket(
  { index, input, registryRoot }: LookupTicketOpts,
): { extid: string; entry: IndexEntry; } | null {
  const match = (wanted: string): { extid: string; entry: IndexEntry; } | null => {
    for (const [key, entry] of Object.entries(index)) {
      if (key.toLowerCase() === wanted) return { extid: key, entry };
    }
    for (const [key, entry] of Object.entries(index)) {
      if (basename(entry.source ?? "").replace(/\.md$/i, "").toLowerCase() === wanted) {
        return { extid: key, entry };
      }
    }
    return null;
  };
  const direct = match(input.replace(/\.md$/i, "").toLowerCase());
  if (direct) return direct;
  if (registryRoot !== undefined) {
    const extid = extidForHash(registryRoot, input);
    if (extid) return match(extid.toLowerCase());
  }
  return null;
}

/** Git-issue hash for an index entry: the explicit `git_issue` link wins
 * (legacy `hash` may carry a shipped commit hash, which is not an issue id),
 * then a real `hash`, then a registry walk by extid. resolveExtid passes
 * non-extid input through verbatim — only trust the result when it is hex. */
export function issueHashFor(repoRoot: string, entry: IndexEntry): string | null {
  if (ISSUE_HASH_RE.test(entry.git_issue ?? "")) return entry.git_issue!;
  if (ISSUE_HASH_RE.test(entry.hash ?? "")) return entry.hash;
  const resolved = resolveExtid(repoRoot, entry.extid ?? "");
  return resolved && ISSUE_HASH_RE.test(resolved.hash) ? resolved.hash : null;
}
