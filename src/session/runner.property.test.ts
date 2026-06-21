import { describe, it, expect } from "vitest";
import fc from "fast-check";

import { SessionRunner } from "./runner.js";
import type {
  Clock,
  ControlChannel,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "../adapters/interfaces.js";
import type { Config, LogEntry } from "../types.js";

/**
 * Property 7: Only completed work blocks are logged.
 *
 * For any phase outcome, the LogStore gains exactly one new work entry when a
 * work block completes, and gains no entry when a work block is cancelled
 * before completion or when a break completes.
 *
 * The SessionRunner is driven entirely through in-memory fakes:
 *   - a controllable fake Clock + fake `wait` that deterministically advances
 *     the clock by one tick each sleep, so timed phases reach completion;
 *   - an in-memory LogStore that records every append;
 *   - a fake ControlChannel that emits "cancel" once the clock crosses a
 *     configured threshold.
 *
 * All durations are whole multiples of the tick interval so phase boundaries
 * land exactly on a tick, making the timeline fully predictable.
 */

const TICK_MS = 1000;

/** A deterministic clock whose `now()` advances only when `wait` is called. */
function makeClock(): { clock: Clock; wait: (ms: number) => Promise<void> } {
  let t = 0;
  const clock: Clock = { now: () => t };
  const wait = (ms: number): Promise<void> => {
    t += ms;
    return Promise.resolve();
  };
  return { clock, wait };
}

/** An in-memory LogStore that records appended entries. */
function makeLogStore(): LogStore & { entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    append: async (entry: LogEntry) => {
      entries.push(entry);
    },
    readAll: async () => entries.slice(),
  };
}

/**
 * A fake ControlChannel that returns "cancel" on the first poll at or after
 * `cancelAtMs` (relative to the clock). `null` disables cancellation.
 */
function makeControl(clock: Clock, cancelAtMs: number | null): ControlChannel {
  return {
    send: async () => {},
    poll: () =>
      cancelAtMs !== null && clock.now() >= cancelAtMs ? "cancel" : null,
  };
}

const noopRenderer: TerminalRenderer = {
  renderCountdown: () => {},
  clear: () => {},
};
const noopNotifier: Notifier = { notify: async () => {} };
const noopSound: SoundPlayer = { play: async () => {} };

/** Build a runner wired to the supplied fakes plus deterministic ids. */
function makeRunner(opts: {
  config: Config;
  clock: Clock;
  wait: (ms: number) => Promise<void>;
  logStore: LogStore;
  control: ControlChannel;
  shouldContinue?: () => boolean;
}): SessionRunner {
  let n = 0;
  return new SessionRunner({
    clock: opts.clock,
    renderer: noopRenderer,
    notifier: noopNotifier,
    sound: noopSound,
    logStore: opts.logStore,
    control: opts.control,
    config: opts.config,
    wait: opts.wait,
    tickMs: TICK_MS,
    shouldContinue: opts.shouldContinue ?? (() => true),
    idFactory: () => `id-${n++}`,
  });
}

describe("SessionRunner — only completed work blocks are logged", () => {
  // Feature: pomodoro-activity-logger, Property 7: Only completed work blocks are logged
  it("logs exactly one work entry per completed work block, and none for cancelled work blocks or completed/cancelled breaks", async () => {
    await fc.assert(
      fc.asyncProperty(
        // Durations as whole tick multiples so boundaries land on a tick.
        // Breaks are >= 2 ticks so a cancel can land strictly inside a break.
        fc.integer({ min: 1, max: 5 }), // work block ticks
        fc.integer({ min: 2, max: 5 }), // short break ticks
        fc.integer({ min: 2, max: 5 }), // long break ticks
        fc.integer({ min: 2, max: 8 }), // cycle length N (>= 2)
        fc.integer({ min: 1, max: 10 }), // work blocks to complete in scenario (a)
        fc.integer({ min: 0, max: 1000 }), // seed selecting K for scenario (c)
        fc.option(fc.string(), { nil: null }), // task label (or null)
        async (
          workTicks,
          shortTicks,
          longTicks,
          cycleLength,
          completeCount,
          kSeed,
          taskLabel,
        ) => {
          const config: Config = {
            workMs: workTicks * TICK_MS,
            shortBreakMs: shortTicks * TICK_MS,
            longBreakMs: longTicks * TICK_MS,
            cycleLength,
          };

          // --- Scenario (a): complete N work blocks then decline -------------
          // shouldContinue returns true for the first N-1 break boundaries and
          // false on the Nth, ending the session after exactly N work blocks.
          {
            const { clock, wait } = makeClock();
            const logStore = makeLogStore();
            let calls = 0;
            const runner = makeRunner({
              config,
              clock,
              wait,
              logStore,
              control: makeControl(clock, null),
              shouldContinue: () => {
                calls += 1;
                return calls < completeCount;
              },
            });

            const result = await runner.run({ taskLabel });

            expect(result.endReason).toBe("declined");
            expect(result.completedWorkBlocks).toBe(completeCount);
            // Exactly one entry per completed work block; all of kind "work".
            expect(logStore.entries).toHaveLength(completeCount);
            for (const entry of logStore.entries) {
              expect(entry.kind).toBe("work");
            }
          }

          // --- Scenario (b): cancel during the first work block --------------
          // The control cancels on the very first poll, before any work block
          // completes, so nothing is ever logged.
          {
            const { clock, wait } = makeClock();
            const logStore = makeLogStore();
            const runner = makeRunner({
              config,
              clock,
              wait,
              logStore,
              control: makeControl(clock, 0),
            });

            const result = await runner.run({ taskLabel });

            expect(result.endReason).toBe("cancelled");
            expect(result.completedWorkBlocks).toBe(0);
            expect(logStore.entries).toHaveLength(0);
          }

          // --- Scenario (c): cancel during a break ---------------------------
          // Complete K work blocks (K <= N-1 so every break is a short break),
          // then cancel one tick into the Kth break. The K completed work
          // blocks are logged; the cancelled break adds nothing.
          {
            const K = 1 + (kSeed % (cycleLength - 1)); // 1 <= K <= N-1
            const roundMs = config.workMs + config.shortBreakMs;
            // Start of the Kth break = K-1 full rounds + the Kth work block.
            const breakKStartMs = (K - 1) * roundMs + config.workMs;
            // One tick into the break: after the work block has completed and
            // been logged, but before the break itself completes.
            const cancelAtMs = breakKStartMs + TICK_MS;

            const { clock, wait } = makeClock();
            const logStore = makeLogStore();
            const runner = makeRunner({
              config,
              clock,
              wait,
              logStore,
              control: makeControl(clock, cancelAtMs),
            });

            const result = await runner.run({ taskLabel });

            expect(result.endReason).toBe("cancelled");
            expect(result.completedWorkBlocks).toBe(K);
            expect(logStore.entries).toHaveLength(K);
            for (const entry of logStore.entries) {
              expect(entry.kind).toBe("work");
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
