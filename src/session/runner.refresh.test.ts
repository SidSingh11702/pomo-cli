/**
 * Integration test for the 1 Hz countdown refresh (Task 11.4, Requirement 2.1).
 *
 * This is an example-based integration test of the {@link SessionRunner}'s
 * render cadence. Using a fake {@link Clock} and a fake `wait` that advances
 * that clock by exactly one tick (`tickMs`) per call, the runner steps through
 * a single work block one tick at a time — fully deterministically, with no
 * real timers. A fake {@link TerminalRenderer} counts `renderCountdown` calls,
 * letting us assert the runner renders the countdown once per elapsed second
 * (the 1 Hz refresh): a 5-second work block at a 1000 ms tick yields exactly
 * five renders, with the rendered `MM:SS` lines counting down each second.
 *
 * The block is followed by a zero-length break and a `shouldContinue` that
 * declines, so the loop ends cleanly after the first work block — keeping the
 * render count attributable solely to the work phase.
 */

import { describe, it, expect } from "vitest";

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

/** A clock whose time advances only when the fake `wait` is called. */
function makeFakeClock(startMs = 0): Clock & { advance(ms: number): void } {
  let t = startMs;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

/** A renderer that records every countdown line it is asked to draw. */
function makeRecordingRenderer(): TerminalRenderer & {
  lines: string[];
  clearCalls: number;
} {
  const state = { lines: [] as string[], clearCalls: 0 };
  return {
    lines: state.lines,
    get clearCalls() {
      return state.clearCalls;
    },
    renderCountdown(line: string) {
      state.lines.push(line);
    },
    clear() {
      state.clearCalls += 1;
    },
  };
}

/** No-op notifier; boundary notifications are irrelevant to refresh cadence. */
const noopNotifier: Notifier = { notify: async () => {} };
/** No-op sound player. */
const noopSound: SoundPlayer = { play: async () => {} };
/** Control channel that never issues pause/resume/cancel. */
const idleControl: ControlChannel = { send: async () => {}, poll: () => null };

/** An in-memory log store collecting appended entries. */
function makeMemoryLogStore(): LogStore & { entries: LogEntry[] } {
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
 * Build a runner whose `wait` advances the fake clock by one tick per call, so
 * each loop iteration moves wall time forward by exactly `tickMs`.
 */
function buildRunner(opts: {
  workMs: number;
  tickMs: number;
  clock: Clock & { advance(ms: number): void };
  renderer: TerminalRenderer;
  logStore: LogStore;
}) {
  const config: Config = {
    workMs: opts.workMs,
    // Zero-length break completes instantly with no renders, so the recorded
    // render count is attributable entirely to the work phase.
    shortBreakMs: 0,
    longBreakMs: 0,
    cycleLength: 4,
  };

  return new SessionRunner({
    clock: opts.clock,
    renderer: opts.renderer,
    notifier: noopNotifier,
    sound: noopSound,
    logStore: opts.logStore,
    control: idleControl,
    config,
    tickMs: opts.tickMs,
    // The fake wait is the only thing that moves the clock — one tick per call.
    wait: async (ms: number) => {
      opts.clock.advance(ms);
    },
    // Decline at the first break boundary so the loop ends after one work block.
    shouldContinue: () => false,
  });
}

describe("SessionRunner — 1 Hz countdown refresh (Req 2.1)", () => {
  it("renders once per second over a 5-second work block", async () => {
    const clock = makeFakeClock(0);
    const renderer = makeRecordingRenderer();
    const logStore = makeMemoryLogStore();

    const runner = buildRunner({
      workMs: 5000,
      tickMs: 1000,
      clock,
      renderer,
      logStore,
    });

    const result = await runner.run();

    // One render per elapsed second: a 5 s block at 1 Hz draws exactly 5 lines.
    expect(renderer.lines).toHaveLength(5);

    // The lines count down each second: 00:05, 00:04, 00:03, 00:02, 00:01.
    expect(renderer.lines).toEqual([
      "00:05",
      "00:04",
      "00:03",
      "00:02",
      "00:01",
    ]);

    // The work block completed and was logged; the session then ended cleanly.
    expect(logStore.entries).toHaveLength(1);
    expect(result.completedWorkBlocks).toBe(1);
    expect(result.status).toBe("ended");
  });

  it("scales the render cadence to the block length (3 s → 3 renders)", async () => {
    const clock = makeFakeClock(0);
    const renderer = makeRecordingRenderer();
    const logStore = makeMemoryLogStore();

    const runner = buildRunner({
      workMs: 3000,
      tickMs: 1000,
      clock,
      renderer,
      logStore,
    });

    await runner.run();

    // 3 s block at 1 Hz → one render per second → 3 renders.
    expect(renderer.lines).toHaveLength(3);
    expect(renderer.lines).toEqual(["00:03", "00:02", "00:01"]);
  });

  it("ticks the clock forward by exactly one second per render", async () => {
    const clock = makeFakeClock(0);
    const renderer = makeRecordingRenderer();
    const logStore = makeMemoryLogStore();

    const runner = buildRunner({
      workMs: 4000,
      tickMs: 1000,
      clock,
      renderer,
      logStore,
    });

    await runner.run();

    // Four renders for a 4 s block, and the fake clock advanced 4 s (one tick
    // per render) before the timer reported complete — confirming a steady
    // one-render-per-second cadence rather than a burst of renders.
    expect(renderer.lines).toHaveLength(4);
    expect(clock.now()).toBe(4000);
  });
});
