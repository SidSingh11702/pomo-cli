import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { reportForDay } from "./logQuery.js";
import type { LogEntry } from "../types.js";

/** Fixed time zone for deterministic day-boundary resolution. */
const TZ = "UTC";

/**
 * Compute an entry's local calendar day the same way the implementation does:
 * the `en-CA` locale's `YYYY-MM-DD` rendering of `startedAtMs` in `TZ`. Used to
 * derive the expected on-day membership independently of `reportForDay`.
 */
function localDay(epochMs: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(epochMs));
}

/** A generator for arbitrary completed work-block log entries. */
const logEntryArb: fc.Arbitrary<LogEntry> = fc
  .record({
    id: fc.uuid(),
    taskLabel: fc.option(fc.string(), { nil: null }),
    // Epoch ms spanning many calendar days (roughly 1970-01-01 .. 2065).
    startedAtMs: fc.integer({ min: 0, max: 3_000_000_000_000 }),
    durationMs: fc.integer({ min: 0, max: 5_000_000 }),
  })
  .map((e) => ({
    id: e.id,
    taskLabel: e.taskLabel,
    startedAtMs: e.startedAtMs,
    endedAtMs: e.startedAtMs + e.durationMs,
    durationMs: e.durationMs,
    kind: "work" as const,
  }));

describe("LogQuery — today's-log filtering", () => {
  // Feature: pomodoro-activity-logger, Property 13: Today's log returns exactly the on-day entries
  it("returns exactly those entries whose start time falls on the target day in the given time zone, and no others", () => {
    fc.assert(
      fc.property(
        fc.array(logEntryArb, { maxLength: 50 }),
        // A target day drawn from the same epoch span, so it frequently
        // coincides with one or more generated entries.
        fc.integer({ min: 0, max: 3_000_000_000_000 }),
        (entries, targetEpochMs) => {
          const day = localDay(targetEpochMs);

          const report = reportForDay(entries, day, TZ);

          // Expected membership computed the same way the implementation does.
          const expected = entries.filter((e) => localDay(e.startedAtMs) === day);

          // The report contains exactly the expected on-day entries (same set,
          // same order) and no others.
          expect(report.entries).toEqual(expected);

          // Every included entry actually falls on the target day.
          for (const e of report.entries) {
            expect(localDay(e.startedAtMs)).toBe(day);
          }

          // No off-day entry is included.
          for (const e of entries) {
            if (localDay(e.startedAtMs) !== day) {
              expect(report.entries).not.toContain(e);
            }
          }

          // The report's date echoes the requested day.
          expect(report.date).toBe(day);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("LogQuery — day-report aggregation", () => {
  // Feature: pomodoro-activity-logger, Property 14: Day report aggregates correctly
  it("reports totalBlocks equal to the count of the day's entries and totalFocusedMs equal to the sum of their durations", () => {
    fc.assert(
      fc.property(
        fc.array(logEntryArb, { maxLength: 50 }),
        // A target day drawn from the same epoch span, so it frequently
        // coincides with one or more generated entries.
        fc.integer({ min: 0, max: 3_000_000_000_000 }),
        (entries, targetEpochMs) => {
          const day = localDay(targetEpochMs);

          const report = reportForDay(entries, day, TZ);

          // Expected on-day entries computed the same way the implementation does.
          const expected = entries.filter((e) => localDay(e.startedAtMs) === day);
          const expectedTotalFocusedMs = expected.reduce(
            (sum, e) => sum + e.durationMs,
            0,
          );

          // totalBlocks equals the count of that day's entries.
          expect(report.totalBlocks).toBe(expected.length);

          // totalFocusedMs equals the sum of that day's entries' durations.
          expect(report.totalFocusedMs).toBe(expectedTotalFocusedMs);
        },
      ),
      { numRuns: 100 },
    );
  });
});
