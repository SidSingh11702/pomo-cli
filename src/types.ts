/**
 * Core data models shared across the `pomo` domain core and adapters.
 *
 * These types mirror the Data Models and Components & Interfaces sections of
 * the design document. They are intentionally free of any I/O or runtime
 * dependencies so the pure domain core can be exercised in isolation.
 */

/**
 * A single phase of the cycle loop. Each phase carries its own duration in
 * milliseconds so the timer can be initialized directly from it.
 */
export type Phase =
  | { kind: "work"; durationMs: number }
  | { kind: "shortBreak"; durationMs: number }
  | { kind: "longBreak"; durationMs: number };

/** The configurable interval durations, in milliseconds. */
export interface Durations {
  workMs: number;
  shortBreakMs: number;
  longBreakMs: number;
}

/** The full persisted configuration: durations plus the cycle length N. */
export interface Config extends Durations {
  cycleLength: number;
}

/**
 * The shape of a user-supplied configuration. Updates are applied as a
 * `Partial<ConfigInput>`, so any subset of these fields may be provided.
 */
export interface ConfigInput {
  workMs: number;
  shortBreakMs: number;
  longBreakMs: number;
  cycleLength: number;
}

/**
 * Immutable timer state. Remaining time is computed as the configured duration
 * minus the active (non-paused) elapsed time derived from these fields.
 */
export interface TimerState {
  /** Configured duration of the current block. */
  durationMs: number;
  /** Wall-clock time (epoch ms) at which the block started. */
  startedAtMs: number;
  /** Total paused time accumulated so far, in milliseconds. */
  accumulatedPausedMs: number;
  /** Wall-clock time the current pause began, or `null` when running. */
  pausedAtMs: number | null;
}

/** In-memory session state owned by the running `start` process. */
export interface SessionState {
  phase: Phase;
  timer: TimerState;
  taskLabel: string | null;
  /** Work blocks completed since the last long break. */
  completedInCycle: number;
  status: "running" | "paused" | "ended";
}

/** A persisted record of a single completed work block. */
export interface LogEntry {
  /** Unique identifier (uuid). */
  id: string;
  taskLabel: string | null;
  /** Epoch ms at which the work block started. */
  startedAtMs: number;
  /** Epoch ms at which the work block ended. */
  endedAtMs: number;
  /** Active (non-paused) elapsed work time, in milliseconds. */
  durationMs: number;
  /** Only completed work blocks are logged. */
  kind: "work";
}

/** Summary of a single local calendar day's completed work blocks. */
export interface DayReport {
  /** Local calendar day, e.g. "2024-05-20". */
  date: string;
  entries: LogEntry[];
  totalBlocks: number;
  totalFocusedMs: number;
}

/**
 * A result that is either a success carrying a value of type `T`, or a failure
 * carrying an error of type `E`. Used by pure validation routines that must
 * report failures without throwing.
 */
export type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };
