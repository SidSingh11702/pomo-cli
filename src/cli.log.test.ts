/**
 * Example-based unit test for the `pomo log` empty-state (Requirement 8.4).
 *
 * Requirement 8.4: when no work blocks were completed today, `pomo log` shows a
 * clear empty-state message together with zero totals (0 blocks, 00:00
 * focused), rather than rendering an entry list.
 *
 * `handleLog` runs fully in-memory here: an in-memory `LogStore`, a fixed
 * `Clock`, a fixed IANA time zone, and a captured `output` function. The other
 * `CliDeps` fields are unused by `handleLog`, so they are supplied as inert
 * stubs. See design.md "CLI Layer" and "Test seams".
 */

import { describe, expect, it } from "vitest";
import type { CliDeps } from "./cli.js";
import { handleLog } from "./cli.js";
import type { Clock } from "./adapters/interfaces.js";
import type { LogEntry } from "./types.js";

/** Fixed time zone in which "today" is resolved for these tests. */
const TIME_ZONE = "America/New_York";

/**
 * 2024-05-20T12:00:00-04:00 in New York. `handleLog` resolves "today" from the
 * clock in TIME_ZONE, so this fixes "today" to the 2024-05-20 calendar day.
 */
const NOW_MS = Date.parse("2024-05-20T12:00:00-04:00");

/** A clock pinned to a fixed instant. */
function createFixedClock(epochMs: number): Clock {
  return { now: () => epochMs };
}

/** In-memory log store returning a fixed list of entries. */
function createLogStore(entries: LogEntry[]): CliDeps["logStore"] {
  return {
    append: async (entry) => {
      entries.push(entry);
    },
    readAll: async () => [...entries],
  };
}

/**
 * Build `CliDeps` wired with an in-memory log store, a fixed clock/time zone,
 * and a captured `output`. Fields unused by `handleLog` are inert stubs; any
 * accidental use would throw and fail the test loudly.
 */
function createDeps(entries: LogEntry[]): {
  deps: CliDeps;
  lines: string[];
} {
  const lines: string[] = [];
  const notUsed = () => {
    throw new Error("dependency not expected to be used by handleLog");
  };
  const deps: CliDeps = {
    logStore: createLogStore(entries),
    clock: createFixedClock(NOW_MS),
    timeZone: TIME_ZONE,
    output: (line: string) => {
      lines.push(line);
    },
    // Unused by handleLog — inert stubs.
    control: {
      send: async () => {},
      poll: () => null,
      acquireLock: () => true,
      releaseLock: () => {},
      isSessionLive: () => false,
    },
    configStore: {
      read: notUsed as never,
      write: notUsed as never,
    },
    renderer: { renderCountdown: () => {}, clear: () => {} },
    notifier: { notify: async () => {} },
    sound: { play: async () => {} },
    errorOutput: () => {},
    exit: () => {},
    createRunner: notUsed as never,
  };
  return { deps, lines };
}

describe("handleLog — today's empty state (Req 8.4)", () => {
  it("shows the empty-state message and zero totals when no entries exist", async () => {
    const { deps, lines } = createDeps([]);

    await handleLog(deps);

    const output = lines.join("\n");
    expect(output).toContain("No work blocks completed today.");
    // Zero totals: 0 blocks and 00:00 focused.
    expect(output).toContain("0 block(s)");
    expect(output).toContain("00:00");
  });

  it("shows the empty state for today when entries belong only to another day", async () => {
    // A completed work block from the previous local day (2024-05-19), which
    // must not count toward today's report.
    const yesterday: LogEntry = {
      id: "entry-yesterday",
      taskLabel: "old task",
      startedAtMs: Date.parse("2024-05-19T09:00:00-04:00"),
      endedAtMs: Date.parse("2024-05-19T09:25:00-04:00"),
      durationMs: 25 * 60_000,
      kind: "work",
    };
    const { deps, lines } = createDeps([yesterday]);

    await handleLog(deps);

    const output = lines.join("\n");
    expect(output).toContain("No work blocks completed today.");
    expect(output).toContain("0 block(s)");
    expect(output).toContain("00:00");
    // The other day's task label must not leak into today's report.
    expect(output).not.toContain("old task");
  });
});
