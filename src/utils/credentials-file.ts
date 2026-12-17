// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { log } from "./output";

export interface LoadedCredentials {
  keyId?: string;
  passphrase?: string;
  passphraseFile?: string;
  author?: string;
  coAuthors?: string[];
  path: string;
  warnings: string[];
}

export interface CredentialsFileRaw {
  key_id?: string;
  keyId?: string;
  passphrase?: string;
  passphrase_file?: string;
  passphraseFile?: string;
  author?: string;
  co_authors?: string[];
  coAuthors?: string[];
}

export interface ParsedCredentialsArgs {
  credentialsFile?: string;
  author?: string;
  coAuthors: string[];
  key?: string;
  passphraseFile?: string;
  passphraseStdin?: boolean;
  passphraseEnv?: string;
  ttl?: number;
  json?: boolean;
  rest: string[];
}

function parseJson(text: string): CredentialsFileRaw {
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("credentials file must contain a JSON object");
  }
  return parsed as CredentialsFileRaw;
}

export function checkPermissions(path: string): { ok: boolean; warnings: string[]; } {
  const warnings: string[] = [];
  try {
    const st = statSync(path);
    const mode = st.mode & 0o777;
    if (mode & 0o022) {
      return { ok: false, warnings: [`credentials file is group/other writable: ${path}`] };
    }
    if (mode & 0o004) {
      warnings.push(`credentials file is world-readable: ${path}`);
    }
  } catch {
    // ignore
  }
  return { ok: true, warnings };
}

export function loadCredentialsFile(path: string): LoadedCredentials {
  const abs = resolve(path);
  const perms = checkPermissions(abs);
  if (!perms.ok) {
    throw new Error(perms.warnings[0] ?? "insecure credentials file");
  }
  const text = readFileSync(abs, "utf-8");
  const rawJson = parseJson(text);
  const baseDir = dirname(abs);
  const resolvePath = (p: string) => (isAbsolute(p) ? p : resolve(baseDir, p));
  const creds: LoadedCredentials = { path: abs, warnings: [...perms.warnings] };
  const keyId = rawJson.key_id ?? rawJson.keyId;
  if (keyId) creds.keyId = String(keyId);
  if (rawJson.passphrase) creds.passphrase = String(rawJson.passphrase);
  const pf = rawJson.passphrase_file ?? rawJson.passphraseFile;
  if (pf) creds.passphraseFile = resolvePath(String(pf));
  if (rawJson.author) creds.author = String(rawJson.author);
  const ca = rawJson.co_authors ?? rawJson.coAuthors;
  if (Array.isArray(ca)) creds.coAuthors = ca.map((x) => String(x));
  for (const w of creds.warnings) log("warn", w);
  return creds;
}

export function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length > 0) out = out.split(s).join("[REDACTED]");
  }
  return out;
}

export function resolveCredentialsFileFromEnvOrFlag(
  flagPath: string | undefined,
): string | undefined {
  if (flagPath) return flagPath;
  const env = process.env.GIWT_CREDENTIALS_FILE;
  return env && env.trim() ? env.trim() : undefined;
}

export function parseCredentialsArgs(args: string[]): ParsedCredentialsArgs {
  const out: ParsedCredentialsArgs = { coAuthors: [], rest: [] };
  let i = 0;
  while (i < args.length) {
    const a = args[i]!;
    if (a === "--credentials-file") {
      out.credentialsFile = args[++i] as string;
      i++;
      continue;
    }
    if (a === "--author") {
      out.author = args[++i] as string;
      i++;
      continue;
    }
    if (a === "--co-author") {
      out.coAuthors.push(args[++i] as string);
      i++;
      continue;
    }
    if (a === "--key") {
      out.key = args[++i] as string;
      i++;
      continue;
    }
    if (a === "--passphrase-file") {
      out.passphraseFile = args[++i] as string;
      i++;
      continue;
    }
    if (a === "--passphrase-stdin") {
      out.passphraseStdin = true;
      i++;
      continue;
    }
    if (a === "--passphrase-env") {
      out.passphraseEnv = args[++i] as string;
      i++;
      continue;
    }
    if (a === "--ttl") {
      out.ttl = Number(args[++i] as string);
      i++;
      continue;
    }
    if (a === "--json") {
      out.json = true;
      i++;
      continue;
    }
    out.rest.push(a);
    i++;
  }
  return out;
}

export function resolvePassphrase(opts: {
  passphraseFile?: string;
  passphraseStdin?: boolean;
  passphraseEnv?: string;
  creds?: LoadedCredentials;
}): { value?: string; error?: string; code?: number; } {
  if (opts.passphraseFile) {
    try {
      return { value: readFileSync(opts.passphraseFile, "utf-8").replace(/\n$/, "") };
    } catch {
      return { error: "secret source unreadable", code: 2 };
    }
  }
  if (opts.passphraseStdin) {
    try {
      const data = readFileSync(0, "utf-8");
      return { value: data.replace(/\n$/, "") };
    } catch {
      return { error: "secret source unreadable", code: 2 };
    }
  }
  if (opts.passphraseEnv) {
    const v = process.env[opts.passphraseEnv];
    if (v === undefined) return { error: "secret source unreadable", code: 2 };
    return { value: v };
  }
  if (opts.creds?.passphrase) return { value: opts.creds.passphrase };
  if (opts.creds?.passphraseFile) {
    try {
      return { value: readFileSync(opts.creds.passphraseFile, "utf-8").replace(/\n$/, "") };
    } catch {
      return { error: "secret source unreadable", code: 2 };
    }
  }
  return { error: "bad args", code: 1 };
}
