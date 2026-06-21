import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { nextBreak, advanceCycle } from "./scheduler.js";
import type { Durations } from "../types.js";

describe("CycleScheduler — cycle cadence and loop ordering", () => {
  // Feature: pomodoro-activity-logger, Property 12: Cycle cadence and loop ordering
  it("schedules a long break after every Nth completed work block, short breaks otherwise, and resets the in-cycle counter to 0 right after each long break", () => {
    fc.assert(
      fc.property(
        // cycle length N >= 1 (boundary value 1 plus realistic range)
        fc.integer({ min: 1, max: 12 }),
        // number of work blocks completed in sequence
        fc.integer({ min: 1, max: 200 }),
        // configured durations used to size the break phases
        fc.record({
          workMs: fc.integer({ min: 1, max: 5_000_000 }),
          shortBreakMs: fc.integer({ min: 1, max: 5_000_000 }),
          longBreakMs: fc.integer({ min: 1, max: 5_000_000 }),
        }),
        (cycleLength, blockCount, config: Durations) => {
          // completedInCycle carried forward across the sequence via advanceCycle.
          let completedInCycle = 0;
          // Independent running count of every completed work block, used to
          // derive the expected long-break cadence (every Nth block).
          let globalCompleted = 0;

          for (let i = 0; i < blockCount; i++) {
            // Compute the break that follows the just-completed work block.
            const phase = nextBreak({ completedInCycle, cycleLength, config });
            globalCompleted++;

            // A long break is due on exactly every Nth completed work block.
            const longBreakDue = globalCompleted % cycleLength === 0;

            if (longBreakDue) {
              expect(phase.kind).toBe("longBreak");
              expect(phase.durationMs).toBe(config.longBreakMs);
            } else {
              expect(phase.kind).toBe("shortBreak");
              expect(phase.durationMs).toBe(config.shortBreakMs);
            }

            // Advance the in-cycle counter for the just-completed block.
            completedInCycle = advanceCycle(completedInCycle, cycleLength);

            // The counter resets to 0 immediately after a long break; otherwise
            // it carries the incremented in-cycle position forward.
            if (longBreakDue) {
              expect(completedInCycle).toBe(0);
            } else {
              expect(completedInCycle).toBe(globalCompleted % cycleLength);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
