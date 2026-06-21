import { describe, it, expect } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { JsonLogStore } from "./logStore.js";
import type { LogEntry } from "../types.js";

/**
 * Generates an arbitrary {@link LogEntry}. Timestamps and durations span a wide
 * positive range; task labels include empty, Unicode, and whitespace strings as
 * well as the null case. Array sizes are kept modest because each property run
 * performs real file I/O.
 */
const logEntryArb: fc.Arbitrary<LogEntry> = fc.record({
  id: fc.uuid(),
  taskLabel: fc.option(fc.string({ unit: "binary" }), { nil: null }),
  startedAtMs: fc.integer({ min: 0, max: 4_000_000_000_000 }),
  endedAtMs: fc.integer({ min: 0, max: 4_000_000_000_000 }),
  durationMs: fc.integer({ min: 0, max: 24 * 60 * 60 * 1000 }),
  kind: fc.constant("work" as const),
});

describe("JsonLogStore — persistence round-trip", () => {
  // Feature: pomodoro-activity-logger, Property 9: Log persistence round-trip
  it("returns exactly the entries that were written from a fresh store instance", async () => {
    await fc.assert(
      fc.asyncProperty(
        // Modest array sizes keep the real file I/O fast across 100 runs.
        fc.array(logEntryArb, { maxLength: 12 }),
        async (entries) => {
          // Unique temp file per run, simulating a clean store on disk.
          const filePath = path.join(
            os.tmpdir(),
            `pomo-logstore-${randomUUID()}.json`,
          );

          try {
            // Append every entry through one store instance.
            const writer = new JsonLogStore(filePath);
            for (const entry of entries) {
              await writer.append(entry);
            }

            // Read from a FRESH store instance pointed at the same path,
            // simulating a process restart with no in-memory state carried over.
            const reader = new JsonLogStore(filePath);
            const readBack = await reader.readAll();

            // Exactly the written entries, in order, with every field preserved.
            expect(readBack).toEqual(entries);
          } finally {
            await fs.rm(filePath, { force: true });
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
