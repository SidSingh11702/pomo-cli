/**
 * LogQuery — pure filtering and summarization of the activity log.
 *
 * Mirrors the LogQuery component in the design document: given the full set of
 * persisted {@link LogEntry} records, a target local calendar day, and the time
 * zone in which "day" should be interpreted, {@link reportForDay} returns a
 * {@link DayReport} containing exactly the entries whose start time falls on the
 * target day, together with the count of those entries and the sum of their
 * focused durations.
 *
 * The function is pure: it performs no I/O and depends only on its inputs. Day
 * membership is decided by the entry's `startedAtMs` (Requirement 8.1 / 8.5,
 * design Property 13); aggregation sums `durationMs` over the on-day entries
 * (Requirement 8.3, design Property 14).
 *
 * See design.md "LogQuery (`src/domain/logQuery.ts`)".
 */

import type { DayReport, LogEntry } from "../types.js";

/**
 * The time zone in which a "local calendar day" is interpreted. An IANA time
 * zone identifier (e.g. "America/New_York", "Europe/London", "UTC") as accepted
 * by `Intl.DateTimeFormat`'s `timeZone` option.
 *
 * Modeled as a string alias so callers can supply any zone the runtime's
 * Intl implementation supports without an enumerated list.
 */
export type TimeZone = string;

/**
 * A formatter that emits the `en-CA` locale's `YYYY-MM-DD` date, which matches
 * the local-calendar-day string format used throughout (e.g. "2024-05-20").
 * Built per call against the requested time zone so day boundaries are resolved
 * in that zone rather than the host's local zone.
 */
function localDayOf(epochMs: number, tz: TimeZone): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(epochMs));

  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Filter `entries` to those whose start time falls on the local calendar day
 * `day` (in time zone `tz`) and summarize them into a {@link DayReport}.
 *
 * An entry is included exactly when the local calendar day of its
 * `startedAtMs`, interpreted in `tz`, equals `day`; entries from any other day
 * are excluded (Requirement 8.1 / 8.5). The report's `totalBlocks` is the count
 * of included entries and `totalFocusedMs` is the sum of their `durationMs`
 * (Requirement 8.3). The original entry order is preserved.
 *
 * @param entries All persisted log entries, in any order, spanning any days.
 * @param day The target local calendar day, formatted `YYYY-MM-DD`.
 * @param tz The time zone in which day boundaries are resolved.
 * @returns A `DayReport` for `day` containing only that day's entries.
 */
export function reportForDay(
  entries: LogEntry[],
  day: string,
  tz: TimeZone,
): DayReport {
  const onDay = entries.filter(
    (entry) => localDayOf(entry.startedAtMs, tz) === day,
  );

  let totalFocusedMs = 0;
  for (const entry of onDay) {
    totalFocusedMs += entry.durationMs;
  }

  return {
    date: day,
    entries: onDay,
    totalBlocks: onDay.length,
    totalFocusedMs,
  };
}
