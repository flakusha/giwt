// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/**
 * `giwt gpg-unlock` — warm and verify the gpg-agent passphrase cache.
 *
 * Command body only; the cache primitives it drives live in
 * src/utils/gpg-cache.ts (see that module for the verified gpg semantics).
 *
 * Usage:
 *   giwt gpg-unlock
 */

import { credentials } from "../utils/credentials";
import type { LoadedCredentials } from "../utils/credentials-file";
import {
  loadCredentialsFile,
  parseCredentialsArgs,
  redactSecrets,
  resolveCredentialsFileFromEnvOrFlag,
  resolvePassphrase,
} from "../utils/credentials-file";
import {
  effectiveAgentSocket,
  effectiveCacheTtl,
  probeCachedPassphrase,
  runSign,
  warmAgentCache,
  warmCacheViaPassphrase,
} from "../utils/gpg-cache";
import { log, raw } from "../utils/output";

// ── CLI ──────────────────────────────────────────────────────────

/** Subcommand entry point (registered in src/cli-registry.ts as `giwt gpg-unlock`). */
export function runGpgUnlock(args: string[] = []): void {
  const parsed = parseCredentialsArgs(args);
  const hasSecretSource = !!(parsed.passphraseFile || parsed.passphraseStdin || parsed.passphraseEnv
    || parsed.credentialsFile || process.env.GIWT_CREDENTIALS_FILE);
  if (!hasSecretSource) {
    const keyId = credentials.keyId;
    if (!keyId) {
      log("error", "Error: AGENT_GPG_KEY_ID not set in .credentials.env");
      log("error", "Copy .credentials.env.example and fill in your values.");
      process.exit(1);
    }
    const ttl = effectiveCacheTtl();
    const socket = effectiveAgentSocket();
    const gnupgHome = process.env.GNUPGHOME ?? "<unset>";
    const expiryNote = `Warm for at most ${ttl}s after this sign. After expiry, headless re-warm`
      + ` needs GIT_GPG_PASSPHRASE or ~/.gpg-passphrase; otherwise unlock manually.`;
    raw(
      `GPG key: ${
        keyId.slice(0, 8)
      }... (effective cache TTL ${ttl}s, agent ${socket}, GNUPGHOME=${gnupgHome})`,
    );
    if (probeCachedPassphrase(keyId).warm) {
      const sign = runSign(keyId, { mode: "default", timeoutMs: 5_000 });
      if (sign.exitCode === 0 && sign.sigCreated) {
        raw(
          `Cache is warm in this process; TTL re-armed via real sign (agent ${socket}, GNUPGHOME=${gnupgHome}, TTL ${ttl}s). ${expiryNote}`,
        );
        process.exit(0);
      }
      log("error", "Warm-cache real sign failed; falling back to cold path.");
      if (sign.stderrOut.trim()) log("error", `gpg stderr: ${sign.stderrOut.trim()}`);
    }
    const warmed = warmAgentCache(keyId, {
      announce: (via) =>
        raw(
          via === "passphrase-source"
            ? "Cache is cold — warming via loopback passphrase source..."
            : "Cache is cold — enter the key passphrase at the pinentry prompt...",
        ),
    });
    if (warmed.via === "none") {
      log("error", "Cache is cold, and this context has no TTY and no passphrase source.");
      log("error", "Run `giwt gpg-unlock` in your terminal to warm it.");
      process.exit(1);
    }
    if (warmed.warm) {
      raw(
        `Passphrase cached (verified in this process; agent ${socket}, GNUPGHOME=${gnupgHome}, TTL ${ttl}s). ${expiryNote}`,
      );
      process.exit(0);
    }
    if (warmed.via === "passphrase-source") {
      log("error", "Failed — the passphrase source did not warm the cache:");
    } else log("error", "Failed — gpg-agent did not accept a passphrase for this key.");
    if (warmed.stderrOut.trim()) log("error", `gpg stderr: ${warmed.stderrOut.trim()}`);
    process.exit(1);
  }

  let creds: LoadedCredentials | undefined;
  const cfPath = resolveCredentialsFileFromEnvOrFlag(parsed.credentialsFile);
  if (cfPath) {
    try {
      creds = loadCredentialsFile(cfPath);
    } catch (e) {
      log("error", String(e instanceof Error ? e.message : e));
      process.exit(1);
    }
  }
  const keyId = parsed.key ?? creds?.keyId ?? credentials.keyId;
  if (!keyId) {
    if (parsed.json) raw(JSON.stringify({ ok: false, error: "key not found" }));
    else log("error", "Error: key not found");
    process.exit(4);
  }
  const listProc = Bun.spawnSync(["gpg", "--list-secret-keys", keyId], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (listProc.exitCode !== 0 || !listProc.stdout.toString().trim()) {
    if (parsed.json) raw(JSON.stringify({ ok: false, error: "key not found" }));
    else log("error", "Error: key not found");
    process.exit(4);
  }
  const ttl = parsed.ttl && Number.isFinite(parsed.ttl) ? parsed.ttl : 28800;
  const json = !!parsed.json;
  const resolved = resolvePassphrase({
    ...(parsed.passphraseFile ? { passphraseFile: parsed.passphraseFile } : {}),
    ...(parsed.passphraseStdin ? { passphraseStdin: true } : {}),
    ...(parsed.passphraseEnv ? { passphraseEnv: parsed.passphraseEnv } : {}),
    ...(creds ? { creds } : {}),
  });
  if (resolved.error || !resolved.value) {
    const code = resolved.code ?? 1;
    if (json) raw(JSON.stringify({ ok: false, error: resolved.error ?? "bad args" }));
    else log("error", `Error: ${resolved.error ?? "bad args"}`);
    process.exit(code);
  }
  const secret = resolved.value as string;
  const warmed = warmCacheViaPassphrase(keyId, secret);
  if (warmed.ok && probeCachedPassphrase(keyId).warm) {
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    if (json) raw(JSON.stringify({ ok: true, key: keyId, expires_at: expiresAt, cached: true }));
    else raw(`Passphrase cached (verified in this process; TTL ${ttl}s).`);
    process.exit(0);
  }
  if (json) raw(JSON.stringify({ ok: false, error: "gpg failure" }));
  else {
    log("error", "Failed — gpg-agent did not accept a passphrase for this key.");
    if (warmed.stderrOut.trim()) {
      log("error", `gpg stderr: ${redactSecrets(warmed.stderrOut.trim(), [secret])}`);
    }
  }
  process.exit(3);
}
