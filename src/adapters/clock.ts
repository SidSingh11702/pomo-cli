/**
 * SystemClock — concrete {@link Clock} backed by the host wall clock.
 *
 * Returns the current time as epoch milliseconds via `Date.now()`. This is the
 * single seam through which the rest of the system reads time, so tests can
 * substitute a deterministic fake.
 *
 * See design.md "Adapters (side effects, behind interfaces)".
 */

import type { Clock } from "./interfaces.js";

/** {@link Clock} implementation that reads the real system time. */
export class SystemClock implements Clock {
  /** Returns the current time as epoch milliseconds. */
  now(): number {
    return Date.now();
  }
}

/** Shared default {@link SystemClock} instance. */
export const systemClock: Clock = new SystemClock();
