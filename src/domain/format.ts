/**
 * Formatter: pure rendering helpers for the countdown display and the
 * today's-log report.
 *
 * Mirrors the Formatter component in the design document:
 *   - `formatMMSS(remainingMs)` -> "MM:SS" (zero-padded, seconds in 00-59)
 *   - `renderLogReport(report)` -> human-readable day report
 *
 * Both functions are pure: they perform no I/O and depend only on their
 * inputs.
 */

import type { DayReport, LogEntry } from "../types.js";

/**
 * Format a non-negative remaining-time value (in milliseconds) as `MM:SS`.
 *
 * Total seconds are computed as `floor(remainingMs / 1000)`. The seconds
 * component is always in the range 00-59 and zero-padded to two digits. The
 * minutes component is zero-padded to a minimum of two digits but may exceed
 * 59 (e.g. a 90-minute block renders as `90:00`).
 *
 * Inputs are non-negative per the contract; any negative input is clamped to
 * zero so the function never produces a malformed string.
 */
export function formatMMSS(remainingMs: number): string {
  const safeMs = remainingMs > 0 ? remainingMs : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return `${mm}:${ss}`;
}

/**
 * Format an epoch-millisecond timestamp as a local `HH:MM` clock time,
 * zero-padded to two digits per component.
 */
function formatStartTime(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Render a single log entry line: its start time, duration, and task label
 * (only when a non-empty label is present).
 */
function renderEntryLine(entry: LogEntry): string {
  const start = formatStartTime(entry.startedAtMs);
  const duration = formatMMSS(entry.durationMs);
  const base = `  ${start}  ${duration}`;
  if (entry.taskLabel !== null && entry.taskLabel.length > 0) {
    return `${base}  ${entry.taskLabel}`;
  }
  return base;
}

/**
 * Render a `DayReport` into a human-readable, multi-line string.
 *
 * The output always includes the report date, one line per included entry
 * (start time, duration, and task label when present), and a totals line
 * carrying the count of completed work blocks and the total focused time.
 */
export function renderLogReport(report: DayReport): string {
  const lines: string[] = [];
  lines.push(`Log for ${report.date}`);

  for (const entry of report.entries) {
    lines.push(renderEntryLine(entry));
  }

  lines.push(
    `Total: ${report.totalBlocks} block(s), ${formatMMSS(report.totalFocusedMs)} focused`,
  );

  return lines.join("\n");
}
