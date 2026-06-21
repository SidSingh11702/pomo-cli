#!/usr/bin/env node
/**
 * `pomo` bin entrypoint.
 *
 * Delegates to the commander-based CLI in {@link module:cli}, parsing the real
 * `process.argv` against production adapters. Any error that escapes a command
 * action is reported and surfaces as a non-zero exit code.
 */

import { run } from "./cli.js";

run().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`pomo: ${message}`);
  process.exit(1);
});
