// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Intake arg parsing (bundle / --remote / --series modes) + principal sanitize. Split from placement-intake-verify.ts for the size gate; re-exported there for call-site compat. */

export interface Parsed {
  bundle?: string;
  remote?: string;
  ref?: string;
  principal?: string;
  machine?: string;
  signature?: string;
  requireSignature: boolean;
  /** Patch-series vector: directory of .patch files (mutually exclusive with bundle). */
  series?: string;
  base?: string;
}

export function parseArgs(args: string[]): Parsed | null {
  const positional: string[] = [];
  let remote: string | undefined;
  let series: string | undefined;
  let base: string | undefined;
  let principal: string | undefined;
  let machine: string | undefined;
  let signature: string | undefined;
  let requireSignature = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = (flag: string): string | undefined => {
      if (arg === flag) return args[++i];
      return arg.startsWith(`${flag}=`) ? arg.slice(flag.length + 1) : undefined;
    };
    let v: string | undefined;
    if ((v = value("--principal")) !== undefined) principal = v;
    else if ((v = value("--machine")) !== undefined) machine = v;
    else if ((v = value("--signature")) !== undefined) signature = v;
    else if ((v = value("--remote")) !== undefined) remote = v;
    else if ((v = value("--series")) !== undefined) series = v;
    else if ((v = value("--base")) !== undefined) base = v;
    else if (arg === "--require-signature") requireSignature = true;
    else if (arg.startsWith("-")) return null;
    else positional.push(arg);
  }
  const bad = principal === "" || machine === "" || signature === "" || remote === ""
    || series === "" || base === "";
  if (bad) return null;
  if (remote !== undefined) {
    if (
      positional.length !== 1 || positional[0] === "" || series !== undefined || base !== undefined
      || signature !== undefined || requireSignature
    ) return null;
    return {
      remote,
      ref: positional[0]!,
      requireSignature,
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  }
  if (series !== undefined) {
    if (positional.length !== 0 || signature !== undefined || requireSignature) return null;
    return {
      requireSignature,
      series,
      ...(base !== undefined && { base }),
      ...(principal !== undefined && { principal }),
      ...(machine !== undefined && { machine }),
    };
  }
  if (positional.length !== 1 || positional[0] === "" || base !== undefined) return null;
  return {
    bundle: positional[0]!,
    requireSignature,
    ...(principal !== undefined && { principal }),
    ...(machine !== undefined && { machine }),
    ...(signature !== undefined && { signature }),
  };
}

export function sanitizePrincipal(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned === "" ? "unknown" : cleaned;
}
