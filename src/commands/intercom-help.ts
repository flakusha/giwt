// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 giwt Contributors

/** Usage text and error path shared by the intercom command family. */

import { log, raw } from "../utils/output";

export const HELP_LINES = [
  "<init|claim|done|ls|read|watch|gc> [flags]",
  "  init                 resolve the project store, create it, expose .tmp/intercom (idempotent)",
  "  claim <lane>         O_EXCL-claim a lane (--owner <id>, --scope <text>); double claim fails",
  "  done <lane>          record completion (--note <text>, --detail <file> to embed)",
  "  ls [--stale]         derived WHO-DOES-WHAT board (--json/--toml/--emoji)",
  "  read [file]          event tail (--last <n>, --json) or raw store file",
  "  watch               stream new claim/done events (--timeout <ms> to bound; Ctrl-C to stop)",
  "  gc [--apply]         retention plan: archive old FIXED, stamp closed lanes stale, compact events",
];

export function usageError(message: string): never {
  log("error", message);
  raw(`Usage: giwt intercom ${HELP_LINES[0] ?? ""}`);
  for (const line of HELP_LINES.slice(1)) raw(line);
  process.exit(1);
}
