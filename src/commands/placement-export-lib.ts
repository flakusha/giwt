// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Argument parsing, classification, and pack hashing for `placement export`. */

import { createHash } from "node:crypto";
import { extname } from "node:path";

export const EXPORT_USAGE =
  "usage: giwt placement export <branch-or-path> --out <dir> [--include <glob>]... [--principal <p>] [--license <v>] [--consent <v>] [--personal-data]";

export const LICENSES = ["CC-BY-4.0", "CC0-1.0", "proprietary", "unknown"] as const;
export const CONSENTS = ["recorded", "not-required", "unknown"] as const;

/** Tight secret-basename denylist: env files, private keys/certs, credential stores. */
export function isSecretBasename(name: string): boolean {
  return (
    name === ".env"
    || name.startsWith(".env.")
    || name.endsWith(".pem")
    || name.endsWith(".key")
    || name.endsWith(".p12")
    || name.startsWith("id_rsa")
    || name.startsWith("id_ed25519")
    || name.startsWith("credentials")
    || name === ".npmrc"
  );
}

export function classifyAsset(path: string): { kind: string; mimeType: string; } {
  const ext = extname(path).toLowerCase();
  const images: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
  };
  const videos: Record<string, string> = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
  };
  if (images[ext]) return { kind: "image", mimeType: images[ext]! };
  if (videos[ext]) return { kind: "video", mimeType: videos[ext]! };
  if (ext === ".latent") return { kind: "latent", mimeType: "application/x-latent" };
  if (ext === ".json") return { kind: "fragment-json", mimeType: "application/json" };
  return { kind: "export", mimeType: "application/octet-stream" };
}

export interface Parsed {
  target: string;
  out: string;
  includes: string[];
  principal?: string;
  license?: string;
  consent?: string;
  personalData: boolean;
}

export function parseArgs(args: string[]): Parsed | null {
  let target: string | undefined;
  let out: string | undefined;
  const includes: string[] = [];
  let principal: string | undefined;
  let license: string | undefined;
  let consent: string | undefined;
  let personalData = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (flag: string): string | undefined => {
      if (arg === flag) return args[++i];
      return arg.startsWith(`${flag}=`) ? arg.slice(flag.length + 1) : undefined;
    };
    let v: string | undefined;
    if ((v = value("--out")) !== undefined) out = v;
    else if ((v = value("--include")) !== undefined) includes.push(v);
    else if ((v = value("--principal")) !== undefined) principal = v;
    else if ((v = value("--license")) !== undefined) license = v;
    else if ((v = value("--consent")) !== undefined) consent = v;
    else if (arg === "--personal-data") personalData = true;
    else if (arg.startsWith("-") || target !== undefined) return null;
    else target = arg;
  }
  if (!target || !out || includes.length === 0) return null;
  if (includes.some((g) => g === "") || principal === "" || out === "") return null;
  if (license !== undefined && !(LICENSES as readonly string[]).includes(license)) return null;
  if (consent !== undefined && !(CONSENTS as readonly string[]).includes(consent)) return null;
  return {
    target,
    out,
    includes,
    personalData,
    ...(principal !== undefined && { principal }),
    ...(license !== undefined && { license }),
    ...(consent !== undefined && { consent }),
  };
}

/** `pack_` + first 16 hex of sha256 over concatenated sorted blob sha256 hex strings. */
export function packIdOf(sortedHashes: string[]): string {
  const h = createHash("sha256");
  for (const sha of sortedHashes) h.update(sha);
  return `pack_${h.digest("hex").slice(0, 16)}`;
}

export function packShaOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
