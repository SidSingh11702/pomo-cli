/**
 * Example-based unit test for declining to continue at a break boundary.
 *
 * Requirement 6.5 (design Error Handling: "User declines to continue at a break
 * boundary"): declining ends the session cleanly with status `ended`, flushes
 * any pending log writes, and stops the loop without running further phases.
 *
 * The whole loop runs deterministically in-memory: a fake clock advanced by a
 * fake `wait`, an in-memory log store, and no-op control/notifier/sound/renderer
 * fakes. See design.md "Test seams".
 */

import { describe, expect, it, vi } from "vitest";
import type {
  Clock,
  ControlChannel,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "../adapters/interfaces.js";
import type { Config, LogEntry } from "../types.js";
import { SessionRunner, type WaitFn } from "./runner.js";

/** A clock whose time only advances when the injected `wait` is called. */
function createFakeClock(): Clock & { advance(ms: number): void } {
  let t = 0;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

/** In-memory log store recording appended entries in order. */
function createInMemoryLogStore(): LogStore & { entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    append: async (entry: LogEntry) => {
      entries.push(entry);
    },
    readAll: async () => [...entries],
  };
}

/** A control channel that never queues a command (no pause/resume/cancel). */
function createSilentControl(): ControlChannel {
  return {
    send: async () => {},
    poll: () => null,
  };
}

describe("SessionRunner — declining at a break boundary (Req 6.5)", () => {
  it("ends cleanly with status 'ended'/'declined', flushing the completed work block", async () => {
    const clock = createFakeClock();
    // `wait` is the deterministic loop pump: sleeping advances the fake clock,
    // so a phase completes after exactly duration/tick ticks.
    const wait: WaitFn = async (ms) => {
      clock.advance(ms);
    };

    const logStore = createInMemoryLogStore();
    const renderer: TerminalRenderer = {
      renderCountdown: vi.fn(),
      clear: vi.fn(),
    };
    const notifier: Notifier = { notify: vi.fn(async () => {}) };
    const sound: SoundPlayer = { play: vi.fn(async () => {}) };

    // Small, tick-aligned durations keep the in-memory run short: one work
    // block then one short break completes before the decision point.
    const config: Config = {
      workMs: 2000,
      shortBreakMs: 1000,
      longBreakMs: 3000,
      cycleLength: 4,
    };

    // Decline at the very first break boundary.
    const shouldContinue = vi.fn(() => false);

    const runner = new SessionRunner({
      clock,
      renderer,
      notifier,
      sound,
      logStore,
      control: createSilentControl(),
      config,
      wait,
      tickMs: 1000,
      shouldContinue,
      idFactory: () => "fixed-id",
    });

    const result = await runner.run({ taskLabel: "write tests" });

    // Resolves cleanly as an ended/declined session.
    expect(result.status).toBe("ended");
    expect(result.endReason).toBe("declined");
    expect(result.completedWorkBlocks).toBe(1);

    // The decision was consulted exactly once (one break boundary reached).
    expect(shouldContinue).toHaveBeenCalledTimes(1);

    // Pending writes were flushed: the completed work block before the break is
    // durably recorded, and nothing more.
    const persisted = await logStore.readAll();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      kind: "work",
      taskLabel: "write tests",
      startedAtMs: 0,
      endedAtMs: 2000,
      durationMs: 2000,
    });

    // The loop terminated cleanly: the terminal was cleared and no further
    // phase ran (only the work-ended and break-ended boundaries fired).
    expect(renderer.clear).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledTimes(2);
    expect(sound.play).toHaveBeenCalledTimes(2);
  });
});
