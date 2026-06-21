/**
 * Log-entry construction — build a {@link LogEntry} from a completed work block.
 *
 * This module is the pure bridge between the running timer model and the
 * persisted activity log. When a work block completes, the SessionRunner hands
 * the block's final {@link TimerState}, the wall-clock end time, and the task
 * label to {@link buildWorkLogEntry}, which produces a fully-populated
 * `LogEntry` ready to append to the Log Store.
 *
 * The entry's `durationMs` is the block's *active* (non-paused) elapsed work
 * time — wall-clock elapsed minus every paused interval — so paused time is
 * never counted as focused time (Requirement 4.2, design Property 8). The task
 * label is carried through verbatim, defaulting to `null` when absent
 * (Requirement 1.2, design Property 2).
 *
 * `id` generation is injectable via the `idFactory` parameter so callers can
 * supply a deterministic factory under test; in production it defaults to a
 * random UUID v4.
 *
 * See design.md "Data Models → LogEntry".
 */

import { v4 as uuidv4 } from "uuid";

import type { LogEntry, TimerState } from "../types.js";
import { activeElapsedMs } from "./timer.js";

/**
 * A function that produces a unique identifier for a new log entry. Injectable
 * so tests can supply deterministic ids; defaults to {@link uuidv4}.
 */
export type IdFactory = () => string;

/** Inputs describing a just-completed work block. */
export interface CompletedWorkBlock {
  /** The work block's final timer state (carries start time and pause math). */
  timer: TimerState;
  /** Wall-clock time (epoch ms) at which the work block ended. */
  endedAtMs: number;
  /** The task label associated with the block, or `null` when none was given. */
  taskLabel: string | null;
}

/**
 * Build a {@link LogEntry} for a completed work block.
 *
 * The resulting entry is always of `kind: "work"` (only completed work blocks
 * are logged). Its `startedAtMs` comes from the block's timer, `endedAtMs` is
 * the supplied completion time, and `durationMs` equals the active (non-paused)
 * elapsed work time computed from the timer at `endedAtMs`. The `taskLabel` is
 * carried through unchanged (`null` when absent).
 *
 * @param block The completed work block: its timer, end time, and task label.
 * @param idFactory Optional id generator; defaults to a random UUID v4.
 * @returns A fully-populated, persistable `LogEntry`.
 */
export function buildWorkLogEntry(
  block: CompletedWorkBlock,
  idFactory: IdFactory = uuidv4,
): LogEntry {
  const { timer, endedAtMs, taskLabel } = block;
  return {
    id: idFactory(),
    kind: "work",
    taskLabel,
    startedAtMs: timer.startedAtMs,
    endedAtMs,
    durationMs: activeElapsedMs(timer, endedAtMs),
  };
}
