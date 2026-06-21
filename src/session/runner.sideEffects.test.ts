import { describe, it, expect } from "vitest";
import { SessionRunner, type WaitFn } from "./runner.js";
import type {
  Clock,
  ControlChannel,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "../adapters/interfaces.js";
import type { Config, LogEntry } from "../types.js";
import {
  workEndedNotification,
  breakEndedNotification,
} from "../domain/notifyText.js";

/**
 * Task 11.3 — unit test for completion side effects.
 *
 * With in-memory fakes, run a session that completes exactly one work block and
 * one break, then declines to continue. Assert the notifier and sound player
 * are each invoked once per boundary with the expected work-ended / break-ended
 * content.
 *
 * Validates: Requirements 3.1, 3.2
 */

/** A recorded notifier invocation. */
interface NotifyCall {
  title: string;
  message: string;
}

/**
 * A mutable fake clock plus a `wait` that advances it deterministically.
 *
 * The runner renders once per tick and then awaits `wait(tickMs)`; advancing
 * the clock by exactly `tickMs` on each wait steps the timer forward one tick
 * at a time, so a work block then a break complete with no real timers.
 */
function makeFakeClockAndWait(startMs: number): {
  clock: Clock;
  wait: WaitFn;
} {
  let current = startMs;
  const clock: Clock = { now: () => current };
  const wait: WaitFn = (ms: number) => {
    current += ms;
    return Promise.resolve();
  };
  return { clock, wait };
}

/** A notifier that records every (title, message) it is asked to fire. */
function makeFakeNotifier(): { notifier: Notifier; calls: NotifyCall[] } {
  const calls: NotifyCall[] = [];
  const notifier: Notifier = {
    notify(title: string, message: string): Promise<void> {
      calls.push({ title, message });
      return Promise.resolve();
    },
  };
  return { notifier, calls };
}

/** A sound player that counts how many times `play()` is invoked. */
function makeFakeSound(): { sound: SoundPlayer; playCount: () => number } {
  let count = 0;
  const sound: SoundPlayer = {
    play(): Promise<void> {
      count += 1;
      return Promise.resolve();
    },
  };
  return { sound, playCount: () => count };
}

/** An in-memory log store. */
function makeFakeLogStore(): { logStore: LogStore; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const logStore: LogStore = {
    append(entry: LogEntry): Promise<void> {
      entries.push(entry);
      return Promise.resolve();
    },
    readAll(): Promise<LogEntry[]> {
      return Promise.resolve([...entries]);
    },
  };
  return { logStore, entries };
}

/** A control channel with no pending commands (the loop is never interrupted). */
function makeFakeControl(): ControlChannel {
  return {
    send: () => Promise.resolve(),
    poll: () => null,
  };
}

/** A no-op terminal renderer. */
function makeNoopRenderer(): TerminalRenderer {
  return {
    renderCountdown: () => {},
    clear: () => {},
  };
}

/** Small, fast-completing durations so the loop steps through quickly. */
const CONFIG: Config = {
  workMs: 2000,
  shortBreakMs: 1000,
  longBreakMs: 5000,
  cycleLength: 4,
};

/**
 * Build a runner that completes exactly one work block and one break, then
 * declines to continue. `shouldContinue` returns false the first time it is
 * consulted (at the break boundary), ending the session cleanly.
 */
function buildRunner(opts: {
  notifier: Notifier;
  sound: SoundPlayer;
  logStore: LogStore;
  clock: Clock;
  wait: WaitFn;
}): SessionRunner {
  return new SessionRunner({
    clock: opts.clock,
    renderer: makeNoopRenderer(),
    notifier: opts.notifier,
    sound: opts.sound,
    logStore: opts.logStore,
    control: makeFakeControl(),
    config: CONFIG,
    wait: opts.wait,
    tickMs: 1000,
    shouldContinue: () => false,
    idFactory: () => "fixed-id",
  });
}

describe("SessionRunner — completion side effects (Req 3.1, 3.2)", () => {
  it("fires the work-ended then break-ended notification with the expected content for one work block + one break", async () => {
    const taskLabel = "write the design doc";
    const { clock, wait } = makeFakeClockAndWait(1_000_000);
    const { notifier, calls } = makeFakeNotifier();
    const { sound, playCount } = makeFakeSound();
    const { logStore } = makeFakeLogStore();

    const runner = buildRunner({ notifier, sound, logStore, clock, wait });
    const result = await runner.run({ taskLabel });

    // Session ended cleanly by declining at the break boundary after exactly
    // one completed work block.
    expect(result.status).toBe("ended");
    expect(result.endReason).toBe("declined");
    expect(result.completedWorkBlocks).toBe(1);

    // Exactly two boundaries fired: work-ended (Req 3.1) then break-ended
    // (Req 3.2), in that order, each with the expected content.
    expect(calls).toEqual([
      workEndedNotification(taskLabel),
      breakEndedNotification(taskLabel),
    ]);

    // The audible cue (Req 3.3) plays once per boundary — one per notification.
    expect(playCount()).toBe(2);
  });

  it("invokes the notifier and sound exactly once each per boundary", async () => {
    const { clock, wait } = makeFakeClockAndWait(0);
    const { notifier, calls } = makeFakeNotifier();
    const { sound, playCount } = makeFakeSound();
    const { logStore } = makeFakeLogStore();

    const runner = buildRunner({ notifier, sound, logStore, clock, wait });
    await runner.run({ taskLabel: null });

    // Two boundaries (work-ended, break-ended) => one notifier call and one
    // sound play per boundary.
    expect(calls).toHaveLength(2);
    expect(playCount()).toBe(2);

    // With no task label, the generic work-ended / break-ended content is used.
    expect(calls[0]).toEqual(workEndedNotification(null));
    expect(calls[1]).toEqual(breakEndedNotification(null));
  });
});
