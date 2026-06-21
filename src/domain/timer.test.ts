import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { beginWork, remainingMs, activeElapsedMs, isComplete, pause, resume } from "./timer.js";
import type { TimerState } from "../types.js";

describe("TimerModel — work-block initialization", () => {
  // Feature: pomodoro-activity-logger, Property 1: Work block initializes from configured duration
  it("begins a work block whose start time is t and whose initial remaining time equals the configured duration", () => {
    fc.assert(
      fc.property(
        // configured work-block duration: positive integer (realistic + boundary bounds)
        fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 }),
        // clock time t at which the block begins
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        (durationMs, t) => {
          const timer = beginWork(durationMs, t);

          // Start time equals t.
          expect(timer.startedAtMs).toBe(t);
          // Initial remaining time (evaluated at the start clock) equals the configured duration.
          expect(remainingMs(timer, t)).toBe(durationMs);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("TimerModel — completion at zero remaining", () => {
  // Feature: pomodoro-activity-logger, Property 4: Completion at zero remaining
  it("clamps remainingMs to 0 and is complete once active elapsed reaches the duration, and is positive/incomplete before", () => {
    fc.assert(
      fc.property(
        fc.record({
          // configured block duration: positive integer.
          durationMs: fc.integer({ min: 1, max: 5_000_000 }),
          // wall-clock time at which the block started.
          startedAtMs: fc.integer({ min: 0, max: 1_000_000_000 }),
          // paused time accumulated across completed pauses.
          accumulatedPausedMs: fc.integer({ min: 0, max: 5_000_000 }),
          // offset (from start) at which an in-progress pause began, or null when running.
          pausedAtOffset: fc.option(fc.integer({ min: 0, max: 5_000_000 }), { nil: null }),
          // offset (from start) of the observation time "now".
          nowOffset: fc.integer({ min: 0, max: 10_000_000 }),
        }),
        ({ durationMs, startedAtMs, accumulatedPausedMs, pausedAtOffset, nowOffset }) => {
          const state: TimerState = {
            durationMs,
            startedAtMs,
            accumulatedPausedMs,
            pausedAtMs: pausedAtOffset === null ? null : startedAtMs + pausedAtOffset,
          };
          const now = startedAtMs + nowOffset;

          const elapsed = activeElapsedMs(state, now);
          const remaining = remainingMs(state, now);
          const complete = isComplete(state, now);

          if (elapsed >= durationMs) {
            // Active elapsed has reached/passed the duration: clamped to exactly 0 and complete.
            expect(remaining).toBe(0);
            expect(complete).toBe(true);
          } else {
            // Active elapsed is below the duration: positive remaining and not complete.
            expect(remaining).toBeGreaterThan(0);
            expect(complete).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("TimerModel — active elapsed excludes paused intervals", () => {
  // Feature: pomodoro-activity-logger, Property 5: Active elapsed time excludes paused intervals
  it("remaining equals duration minus active (non-paused) elapsed, stays constant through each pause, and resumes from the value held at the moment of pausing", () => {
    fc.assert(
      fc.property(
        fc.record({
          // configured block duration: positive integer.
          durationMs: fc.integer({ min: 1, max: 5_000_000 }),
          // wall-clock time at which the block started.
          startedAtMs: fc.integer({ min: 0, max: 1_000_000_000 }),
          // A sequence of non-overlapping intervals: run for `runMs` (active),
          // then pause for `pauseMs`. Applied in order, they never overlap.
          segments: fc.array(
            fc.record({
              runMs: fc.integer({ min: 0, max: 200_000 }),
              pauseMs: fc.integer({ min: 1, max: 200_000 }),
            }),
            { minLength: 0, maxLength: 12 },
          ),
          // A final run interval after the last pause/resume.
          finalRunMs: fc.integer({ min: 0, max: 200_000 }),
        }),
        ({ durationMs, startedAtMs, segments, finalRunMs }) => {
          let state: TimerState = beginWork(durationMs, startedAtMs);
          let now = startedAtMs;
          // Wall-clock time spent paused so far (excluded from active elapsed).
          let totalPausedMs = 0;
          // Total active (running) time accumulated so far.
          let activeRunMs = 0;

          const expectedRemaining = (active: number) =>
            Math.max(0, durationMs - active);

          for (const { runMs, pauseMs } of segments) {
            // --- run interval: time advances while the timer is active ---
            now += runMs;
            activeRunMs += runMs;
            // Remaining excludes all previously paused time.
            expect(remainingMs(state, now)).toBe(expectedRemaining(activeRunMs));
            // Active elapsed equals wall-clock elapsed minus total paused time.
            expect(activeElapsedMs(state, now)).toBe(
              Math.max(0, now - startedAtMs - totalPausedMs),
            );

            // --- pause begins: capture the held remaining value ---
            state = pause(state, now);
            const remainingAtPause = remainingMs(state, now);
            expect(remainingAtPause).toBe(expectedRemaining(activeRunMs));

            // --- paused interval: wall-clock advances but remaining is frozen ---
            now += pauseMs;
            totalPausedMs += pauseMs;
            expect(remainingMs(state, now)).toBe(remainingAtPause);

            // --- resume: remaining continues from exactly the paused value ---
            state = resume(state, now);
            expect(remainingMs(state, now)).toBe(remainingAtPause);
          }

          // --- final active run after all pauses ---
          now += finalRunMs;
          activeRunMs += finalRunMs;
          expect(remainingMs(state, now)).toBe(expectedRemaining(activeRunMs));
          // Overall: active elapsed equals the sum of run intervals only.
          expect(activeElapsedMs(state, now)).toBe(
            Math.min(activeRunMs, Math.max(0, now - startedAtMs)),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
