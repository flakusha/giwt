// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Fetch-intake helpers: remote redaction, default principal, idempotency scan. */
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

/** Strip userinfo + query/fragment; scp-like and plain paths unchanged. */
export function redactRemoteUri(uri: string): string {
  const m = uri.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)(?:[?#].*)?$/);
  if (m) {
    const authority = m[2]!;
    const at = authority.lastIndexOf("@");
    const host = at >= 0 ? authority.slice(at + 1) : authority;
    return `${m[1]}${host}${m[3] ?? ""}`;
  }
  if (/^[^\s/:@]+@[^\s/:]+:/.test(uri)) return uri; // scp-like ssh form
  return uri.split(/[?#]/)[0]!;
}

// oxlint-disable-next-line giwt-style/options-object-params -- three-way fallback inputs, one call site
export function defaultPrincipal(remoteArg: string, url: string, named: boolean): string {
  if (named) return remoteArg;
  try {
    const host = new URL(redactRemoteUri(url)).hostname;
    if (host) return host;
  } catch { /* plain path: fall through to basename */ }
  const base = basename(redactRemoteUri(url)).replace(/\.git$/, "");
  return base === "" || base === "." ? "unknown" : base;
}

// oxlint-disable-next-line giwt-style/options-object-params -- three match keys, one call site
export function findFetchReceivedId(
  recordPath: string,
  headSha: string,
  uri: string,
): string | null {
  if (!existsSync(recordPath)) return null;
  for (const line of readFileSync(recordPath, "utf8").split("\n")) {
    try {
      const rec = JSON.parse(line) as {
        id?: string;
        state?: string;
        source?: { kind?: string; uri?: string; };
        refs?: { head?: string; };
      };
      if (
        rec.state === "worktree-created" && rec.source?.kind === "fetch"
        && rec.source?.uri === uri && rec.refs?.head === headSha && rec.id
      ) {
        return rec.id;
      }
    } catch { /* skip malformed line */ }
  }
  return null;
}
