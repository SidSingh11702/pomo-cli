/**
 * TimerModel — pure timer math for work/break blocks.
 *
 * The timer is modeled as immutable {@link TimerState} plus pure transitions.
 * Remaining time is computed from the configured duration minus the accumulated
 * *active* (non-paused) elapsed time. All functions are pure and never mutate
 * their inputs; every transition returns a fresh {@link TimerState}.
 *
 * Clock anomalies (e.g. NTP jumping backwards) are tolerated: elapsed values
 * are clamped to be non-negative, so remaining time is never negative and a
 * timer never reports more than its configured duration remaining.
 *
 * See design.md "TimerModel (`src/domain/timer.ts`)".
 */

import type { Phase, TimerState } from "../types.js";

/**
 * Construct a fresh timer for a block of the given configured duration that
 * begins running at `startedAtMs`. The timer starts unpaused with no
 * accumulated paused time, so its initial remaining time equals `durationMs`.
 *
 * @param durationMs Configured duration of the block, in milliseconds.
 * @param startedAtMs Wall-clock time (epoch ms) at which the block starts.
 */
export function beginTimer(durationMs: number, startedAtMs: number): TimerState {
  return {
    durationMs: Math.max(0, durationMs),
    startedAtMs,
    accumulatedPausedMs: 0,
    pausedAtMs: null,
  };
}

/**
 * Begin a work block from a configured duration and start clock.
 *
 * Convenience wrapper over {@link beginTimer} for the common case of starting a
 * work phase. Requirements 1.1 / 1.4: a work block begins using the configured
 * work-block duration and records its start time and duration.
 *
 * @param durationMs Configured work-block duration, in milliseconds.
 * @param startedAtMs Wall-clock time (epoch ms) at which the work block starts.
 */
export function beginWork(durationMs: number, startedAtMs: number): TimerState {
  return beginTimer(durationMs, startedAtMs);
}

/**
 * Begin a timer directly from a {@link Phase}, using the phase's duration.
 *
 * @param phase The phase (work / shortBreak / longBreak) to start.
 * @param startedAtMs Wall-clock time (epoch ms) at which the phase starts.
 */
export function beginPhase(phase: Phase, startedAtMs: number): TimerState {
  return beginTimer(phase.durationMs, startedAtMs);
}

/**
 * Total active (non-paused) elapsed time at `nowMs`, clamped to be within
 * `[0, durationMs]` is NOT applied here — this returns raw active elapsed
 * clamped only to be non-negative. Used by {@link remainingMs} and
 * {@link isComplete}, and by the log-entry builder to derive a completed work
 * block's `durationMs`.
 *
 * Active elapsed = wall-clock since start − all paused time (both the time
 * accumulated across completed pauses and the in-progress pause, if any).
 * Backward clock jumps cannot make this negative.
 */
export function activeElapsedMs(state: TimerState, nowMs: number): number {
  const wallElapsed = Math.max(0, nowMs - state.startedAtMs);
  // Paused time currently in progress (if the timer is paused).
  const currentPause =
    state.pausedAtMs === null ? 0 : Math.max(0, nowMs - state.pausedAtMs);
  const totalPaused = state.accumulatedPausedMs + currentPause;
  return Math.max(0, wallElapsed - totalPaused);
}

/**
 * Remaining time for the block at `nowMs`, in milliseconds.
 *
 * Computed as the configured duration minus the active (non-paused) elapsed
 * time, clamped to be `>= 0`. While paused, the active elapsed time is held
 * constant, so the remaining time does not change during a pause and resumes
 * from exactly the value it held at the moment of pausing.
 */
export function remainingMs(state: TimerState, nowMs: number): number {
  return Math.max(0, state.durationMs - activeElapsedMs(state, nowMs));
}

/**
 * Pause the timer at `nowMs`, suspending the countdown so no further active
 * time elapses until {@link resume} is called.
 *
 * Pausing an already-paused timer is a no-op (the original pause start is
 * preserved), keeping the operation idempotent.
 */
export function pause(state: TimerState, nowMs: number): TimerState {
  if (state.pausedAtMs !== null) {
    return state;
  }
  return { ...state, pausedAtMs: nowMs };
}

/**
 * Resume a paused timer at `nowMs`, folding the just-completed pause interval
 * into `accumulatedPausedMs` so future remaining-time computations exclude it.
 *
 * Resuming a timer that is not paused is a no-op. Backward clock jumps during
 * the pause cannot reduce accumulated paused time (the interval is clamped to
 * be non-negative).
 */
export function resume(state: TimerState, nowMs: number): TimerState {
  if (state.pausedAtMs === null) {
    return state;
  }
  const pausedFor = Math.max(0, nowMs - state.pausedAtMs);
  return {
    ...state,
    accumulatedPausedMs: state.accumulatedPausedMs + pausedFor,
    pausedAtMs: null,
  };
}

/**
 * Whether the block is complete at `nowMs`: true once the active (non-paused)
 * elapsed time is at least the configured duration, i.e. remaining time has
 * reached zero.
 */
export function isComplete(state: TimerState, nowMs: number): boolean {
  return remainingMs(state, nowMs) <= 0;
}
