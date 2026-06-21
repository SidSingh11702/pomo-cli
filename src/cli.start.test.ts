import { describe, it, expect } from "vitest";

import {
  buildProgram,
  handleStart,
  type CliDeps,
  type ControlChannelWithLock,
  type RunnerFactory,
} from "./cli.js";
import type {
  Clock,
  ConfigStore,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "./adapters/interfaces.js";
import type { Config } from "./types.js";

/**
 * Task 12.2 — unit test for concurrent-session refusal.
 *
 * When a live session lock already exists, `pomo start` must refuse to start a
 * second session: it reports "A session is already running.", exits non-zero,
 * acquires no lock, and never builds or runs a {@link SessionRunner}.
 *
 * Validates: Requirements 1.3
 */

/** The default config returned by the fake config store (never read here). */
const CONFIG: Config = {
  workMs: 1_500_000,
  shortBreakMs: 300_000,
  longBreakMs: 900_000,
  cycleLength: 4,
};

/**
 * A fake control channel + session lock that reports a *live* session, and
 * records whether the lock was acquired or released. `acquireLock` must never
 * be reached when a session is already live (Req 1.3).
 */
function makeLiveControl(): ControlChannelWithLock & {
  acquireCount: () => number;
} {
  let acquired = 0;
  return {
    send: () => Promise.resolve(),
    poll: () => null,
    isSessionLive: () => true,
    acquireLock: () => {
      acquired += 1;
      return true;
    },
    releaseLock: () => {},
    acquireCount: () => acquired,
  };
}

/** A config store stub; reading it would imply the guard was bypassed. */
function makeFakeConfigStore(): ConfigStore & { readCount: () => number } {
  let reads = 0;
  return {
    read: () => {
      reads += 1;
      return Promise.resolve(CONFIG);
    },
    write: () => Promise.resolve(),
    readCount: () => reads,
  };
}

/** Unused side-effect adapters — present only to satisfy {@link CliDeps}. */
const noopClock: Clock = { now: () => 0 };
const noopRenderer: TerminalRenderer = {
  renderCountdown: () => {},
  clear: () => {},
};
const noopNotifier: Notifier = { notify: () => Promise.resolve() };
const noopSound: SoundPlayer = { play: () => Promise.resolve() };
const noopLogStore: LogStore = {
  append: () => Promise.resolve(),
  readAll: () => Promise.resolve([]),
};

/**
 * Build {@link CliDeps} with a live-session control channel and captured
 * output/exit. The runner factory throws if invoked, so any attempt to build a
 * {@link SessionRunner} fails the test loudly.
 */
function makeDeps(): {
  deps: CliDeps;
  errors: string[];
  exitCodes: number[];
  control: ReturnType<typeof makeLiveControl>;
  configStore: ReturnType<typeof makeFakeConfigStore>;
  runnerBuilt: () => boolean;
} {
  const errors: string[] = [];
  const exitCodes: number[] = [];
  const control = makeLiveControl();
  const configStore = makeFakeConfigStore();
  let built = false;

  const createRunner: RunnerFactory = () => {
    built = true;
    throw new Error("SessionRunner must not be created when a session is live");
  };

  const deps: CliDeps = {
    control,
    logStore: noopLogStore,
    configStore,
    clock: noopClock,
    renderer: noopRenderer,
    notifier: noopNotifier,
    sound: noopSound,
    output: () => {},
    errorOutput: (line) => errors.push(line),
    exit: (code) => exitCodes.push(code),
    timeZone: "UTC",
    createRunner,
  };

  return {
    deps,
    errors,
    exitCodes,
    control,
    configStore,
    runnerBuilt: () => built,
  };
}

describe("pomo start — concurrent-session refusal (Req 1.3)", () => {
  it("handleStart refuses, reports the message, exits non-zero, and starts no session", async () => {
    const { deps, errors, exitCodes, control, configStore, runnerBuilt } =
      makeDeps();

    await handleStart(deps, null);

    // Reports the exact refusal message to standard error.
    expect(errors).toContain("A session is already running.");
    // Exits with a non-zero code.
    expect(exitCodes).toHaveLength(1);
    expect(exitCodes[0]).not.toBe(0);
    // The lock was NOT acquired and no SessionRunner was created/run.
    expect(control.acquireCount()).toBe(0);
    expect(configStore.readCount()).toBe(0);
    expect(runnerBuilt()).toBe(false);
  });

  it("refuses via the commander program for `pomo start`", async () => {
    const { deps, errors, exitCodes, control, runnerBuilt } = makeDeps();

    const program = buildProgram(deps);
    await program.parseAsync(["node", "pomo", "start"]);

    expect(errors).toContain("A session is already running.");
    expect(exitCodes[0]).not.toBe(0);
    expect(control.acquireCount()).toBe(0);
    expect(runnerBuilt()).toBe(false);
  });

  it("refuses even when a task label is supplied", async () => {
    const { deps, errors, exitCodes, control, runnerBuilt } = makeDeps();

    await handleStart(deps, "write the report");

    expect(errors).toContain("A session is already running.");
    expect(exitCodes[0]).not.toBe(0);
    expect(control.acquireCount()).toBe(0);
    expect(runnerBuilt()).toBe(false);
  });
});
