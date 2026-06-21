import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { buildWorkLogEntry } from "./logEntry.js";
import { beginWork, pause, resume, activeElapsedMs } from "./timer.js";
import type { TimerState } from "../types.js";

describe("logEntry — task-label propagation", () => {
  // Feature: pomodoro-activity-logger, Property 2: Task label propagates to the log entry
  it("carries the provided task label (or null) onto the resulting log entry", () => {
    fc.assert(
      fc.property(
        // Task label: arbitrary strings (empty, Unicode, whitespace) plus the null case.
        fc.option(fc.string({ unit: "binary" }), { nil: null }),
        // Configured work-block duration: positive integer.
        fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 }),
        // Wall-clock start time of the block.
        fc.integer({ min: 0, max: 1_000_000_000 }),
        // Offsets (from start) for an optional pause/resume and the completion time.
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (taskLabel, durationMs, startedAtMs, pauseOffset, resumeExtra, endOffset) => {
          // Construct a completed work block: a work timer, optionally paused and
          // resumed, observed at a completion wall-clock time.
          let timer: TimerState = beginWork(durationMs, startedAtMs);
          const pausedAt = startedAtMs + pauseOffset;
          const resumedAt = pausedAt + resumeExtra;
          timer = pause(timer, pausedAt);
          timer = resume(timer, resumedAt);
          const endedAtMs = Math.max(resumedAt, startedAtMs + endOffset);

          // Deterministic id factory so the test is reproducible.
          const idFactory = () => "fixed-id";

          const entry = buildWorkLogEntry({ timer, endedAtMs, taskLabel }, idFactory);

          // The task label is carried through verbatim (null when none was given).
          expect(entry.taskLabel).toBe(taskLabel);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("logEntry — field consistency", () => {
  // Feature: pomodoro-activity-logger, Property 8: Log entry fields are consistent
  it("records start time, end time, task label, kind=work, and active-elapsed durationMs", () => {
    fc.assert(
      fc.property(
        // Task label: arbitrary strings (empty, Unicode, whitespace) plus the null case.
        fc.option(fc.string({ unit: "binary" }), { nil: null }),
        // Configured work-block duration: positive integer.
        fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 }),
        // Wall-clock start time of the block.
        fc.integer({ min: 0, max: 1_000_000_000 }),
        // A random pause/resume schedule expressed as a sequence of non-overlapping
        // intervals: each entry contributes a gap of active time before the pause
        // begins, then a pause of the given length before resuming.
        fc.array(
          fc.record({
            activeGapMs: fc.integer({ min: 0, max: 1_000_000 }),
            pauseLenMs: fc.integer({ min: 0, max: 1_000_000 }),
          }),
          { maxLength: 8 },
        ),
        // Extra active time (after the last resume) before the block completes.
        fc.integer({ min: 0, max: 1_000_000 }),
        (taskLabel, durationMs, startedAtMs, schedule, tailActiveMs) => {
          // Build a completed work block by walking a wall-clock cursor forward,
          // applying each pause/resume pair in order so all intervals are
          // strictly non-overlapping and increasing.
          let timer: TimerState = beginWork(durationMs, startedAtMs);
          let cursor = startedAtMs;
          for (const { activeGapMs, pauseLenMs } of schedule) {
            cursor += activeGapMs; // active time accrues before this pause
            timer = pause(timer, cursor);
            cursor += pauseLenMs; // paused interval (excluded from active time)
            timer = resume(timer, cursor);
          }
          const endedAtMs = cursor + tailActiveMs;

          const idFactory = () => "fixed-id";
          const entry = buildWorkLogEntry({ timer, endedAtMs, taskLabel }, idFactory);

          // Start time mirrors the timer's recorded start.
          expect(entry.startedAtMs).toBe(timer.startedAtMs);
          // End time is the supplied completion time.
          expect(entry.endedAtMs).toBe(endedAtMs);
          // Task label is carried through verbatim.
          expect(entry.taskLabel).toBe(taskLabel);
          // Only completed work blocks are logged.
          expect(entry.kind).toBe("work");
          // Duration equals the active (non-paused) elapsed work time.
          expect(entry.durationMs).toBe(activeElapsedMs(timer, endedAtMs));
        },
      ),
      { numRuns: 100 },
    );
  });
});
