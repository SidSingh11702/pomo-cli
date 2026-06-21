/**
 * CycleScheduler — pure cycle-loop scheduling logic.
 *
 * Given the number of work blocks completed in the current cycle and the cycle
 * length N, these functions decide which break follows a just-completed work
 * block and how the in-cycle completed-block counter advances. They contain no
 * I/O and depend only on the shared domain types.
 *
 * See the design document, "CycleScheduler (`src/domain/scheduler.ts`)" and
 * Correctness Property 12 (cycle cadence and loop ordering).
 */

import type { Durations, Phase } from "../types.js";

/**
 * Input to {@link nextBreak}: the in-cycle completed-block counter (the number
 * of work blocks completed since the last long break, *before* counting the
 * just-completed block), the cycle length N, and the configured durations used
 * to size the resulting break phase.
 */
export interface SchedulerInput {
  /** Work blocks completed since the last long break, before this block. */
  completedInCycle: number;
  /** Cycle length N: a long break is taken after every N work blocks. */
  cycleLength: number;
  /** Configured interval durations, used to size the break phase. */
  config: Durations;
}

/**
 * Decide the break that follows the just-completed work block.
 *
 * The just-completed block raises the in-cycle count to
 * `completedInCycle + 1`. When that count reaches the cycle length N, a long
 * break is scheduled (Requirement 6.2); otherwise a short break is scheduled
 * (Requirement 6.1). The returned phase carries the matching configured
 * duration.
 *
 * Pure: no I/O, no mutation of the input.
 */
export function nextBreak(input: SchedulerInput): Phase {
  const { completedInCycle, cycleLength, config } = input;
  const countAfterThisBlock = completedInCycle + 1;
  const longBreakDue = countAfterThisBlock >= cycleLength;

  return longBreakDue
    ? { kind: "longBreak", durationMs: config.longBreakMs }
    : { kind: "shortBreak", durationMs: config.shortBreakMs };
}

/**
 * Return the in-cycle completed-block counter after a work block.
 *
 * The counter is incremented for the just-completed block. When the increment
 * reaches the cycle length N — i.e. a long break is taken — the counter resets
 * to 0 (Requirements 6.2, 6.4); otherwise it carries the incremented value
 * forward into the next iteration of the cycle.
 *
 * Pure: no I/O, no mutation.
 */
export function advanceCycle(completedInCycle: number, cycleLength: number): number {
  const next = completedInCycle + 1;
  return next >= cycleLength ? 0 : next;
}
