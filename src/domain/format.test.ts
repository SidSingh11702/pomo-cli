import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { formatMMSS, renderLogReport } from "./format.js";
import type { DayReport, LogEntry } from "../types.js";

describe("Formatter — MM:SS countdown rendering", () => {
  // Feature: pomodoro-activity-logger, Property 3: Countdown renders as well-formed MM:SS
  it("renders any non-negative remaining time as zero-padded MM:SS that parses back to floor(ms/1000) total seconds", () => {
    fc.assert(
      fc.property(
        // non-negative remaining-time value in milliseconds, spanning sub-second
        // up to multi-hour blocks (minutes may exceed 59).
        fc.integer({ min: 0, max: 100 * 60 * 60 * 1000 }),
        (remainingMs) => {
          const formatted = formatMMSS(remainingMs);

          // Well-formed MM:SS: minutes are at least two digits (may exceed 59),
          // seconds are exactly two digits in 00-59.
          expect(formatted).toMatch(/^\d{2,}:[0-5]\d$/);

          // Parses back to floor(remainingMs / 1000) total seconds.
          const [mmStr, ssStr] = formatted.split(":");
          const minutes = Number(mmStr);
          const seconds = Number(ssStr);
          const totalSeconds = minutes * 60 + seconds;

          expect(totalSeconds).toBe(Math.floor(remainingMs / 1000));
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("Formatter — rendered report detail coverage", () => {
  // Compute the same local HH:MM start-time string the implementation uses.
  function expectedStartTime(epochMs: number): string {
    const d = new Date(epochMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  // Generator for arbitrary log entries.
  const logEntryArb: fc.Arbitrary<LogEntry> = fc.record({
    id: fc.uuid(),
    taskLabel: fc.option(fc.string(), { nil: null }),
    startedAtMs: fc.integer({ min: 0, max: 4_102_444_800_000 }),
    endedAtMs: fc.integer({ min: 0, max: 4_102_444_800_000 }),
    durationMs: fc.integer({ min: 0, max: 100 * 60 * 60 * 1000 }),
    kind: fc.constant("work" as const),
  });

  // Generator for arbitrary DayReports with arbitrary entries.
  const dayReportArb: fc.Arbitrary<DayReport> = fc.record({
    date: fc.string(),
    entries: fc.array(logEntryArb, { maxLength: 20 }),
    totalBlocks: fc.integer({ min: 0, max: 100 }),
    totalFocusedMs: fc.integer({ min: 0, max: 100 * 60 * 60 * 1000 }),
  });

  // Feature: pomodoro-activity-logger, Property 15: Rendered report contains each entry's details
  it("contains each included entry's start time, duration, and task label (when present)", () => {
    fc.assert(
      fc.property(dayReportArb, (report) => {
        const rendered = renderLogReport(report);

        for (const entry of report.entries) {
          // Start time formatted as local HH:MM, exactly as the implementation does.
          expect(rendered).toContain(expectedStartTime(entry.startedAtMs));

          // Duration formatted via formatMMSS.
          expect(rendered).toContain(formatMMSS(entry.durationMs));

          // Task label substring when it is non-empty.
          if (entry.taskLabel !== null && entry.taskLabel.length > 0) {
            expect(rendered).toContain(entry.taskLabel);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
