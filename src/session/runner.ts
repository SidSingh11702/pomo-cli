/**
 * SessionRunner — orchestrates the Pomodoro cycle loop.
 *
 * The runner drives the alternating work/break phases described in the design
 * document's "Session loop" sequence diagram. Each phase is timed by the pure
 * {@link TimerModel}; the runner renders the countdown at 1 Hz via the injected
 * {@link Clock} and {@link TerminalRenderer}, polls the {@link ControlChannel}
 * for pause/resume/cancel between ticks, fires the {@link Notifier} and
 * {@link SoundPlayer} at each boundary, appends a {@link LogEntry} to the
 * {@link LogStore} *only* when a work block completes, advances the cycle via
 * the {@link CycleScheduler}, and ends the session cleanly when the user
 * declines to continue at a break boundary.
 *
 * Every side effect is injected as an interface and every timing decision is
 * driven through an injectable `wait` function and `Clock`, so the entire loop
 * runs deterministically in-memory under test with fakes (no real timers, no
 * real I/O). See design.md "Session loop" and "Test seams".
 *
 * Requirements: 1.1 (begin work block), 2.1 (1 Hz render), 3.1/3.2
 * (work/break completion notifications + sound), 4.1/4.3/4.4 (log only
 * completed work blocks), 6.3 (continue the loop after a break), 6.5 (decline
 * ends the session cleanly), 7.1/7.2/7.3/7.5 (pause/resume/cancel).
 */

import type {
  Clock,
  ControlChannel,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "../adapters/interfaces.js";
import type { Config, Phase, TimerState } from "../types.js";
import { formatMMSS } from "../domain/format.js";
import { buildWorkLogEntry, type IdFactory } from "../domain/logEntry.js";
import { advanceCycle, nextBreak } from "../domain/scheduler.js";
import {
  beginPhase,
  beginWork,
  isComplete,
  pause,
  remainingMs,
  resume,
} from "../domain/timer.js";
import {
  breakEndedNotification,
  workEndedNotification,
} from "../domain/notifyText.js";

/** A function that sleeps for `ms` milliseconds before resolving. */
export type WaitFn = (ms: number) => Promise<void>;

/**
 * Decision callback consulted at each break boundary. Returning a falsy value
 * (or a promise resolving to one) ends the session cleanly (Requirement 6.5);
 * a truthy value continues the loop into the next work block (Requirement 6.3).
 */
export type ContinueDecision = () => boolean | Promise<boolean>;

/** Why the session loop terminated. */
export type SessionEndReason = "cancelled" | "declined";

/** Summary of a finished session run. */
export interface SessionResult {
  /** Sessions always finish in the `ended` state. */
  status: "ended";
  /** Whether the session stopped via cancel or by declining at a break. */
  endReason: SessionEndReason;
  /** Total number of work blocks that completed (and were logged). */
  completedWorkBlocks: number;
}

/**
 * Constructor dependencies and behavior knobs for the {@link SessionRunner}.
 *
 * The adapter interfaces and the resolved {@link Config} are required; the
 * remaining fields are injectable seams with production-friendly defaults so
 * tests can drive the loop deterministically.
 */
export interface SessionRunnerOptions {
  /** Wall-clock source. A fake clock makes timing deterministic under test. */
  clock: Clock;
  /** Renders the live countdown line. */
  renderer: TerminalRenderer;
  /** Fires desktop notifications at phase boundaries. */
  notifier: Notifier;
  /** Plays the audible completion cue at phase boundaries. */
  sound: SoundPlayer;
  /** Durable store; receives one entry per completed work block. */
  logStore: LogStore;
  /** IPC channel polled between ticks for pause/resume/cancel. */
  control: ControlChannel;
  /** Resolved configuration (durations + cycle length N). */
  config: Config;
  /**
   * Sleep between ticks. Defaults to a real `setTimeout`-backed wait; a fake
   * that advances the fake clock lets tests step the loop one tick at a time.
   */
  wait?: WaitFn;
  /** Tick interval in milliseconds. Defaults to 1000 (1 Hz refresh). */
  tickMs?: number;
  /**
   * Break-boundary continue decision. Defaults to always continuing (the loop
   * then runs until cancelled); inject a function returning `false` to end the
   * session at a break boundary (Requirement 6.5).
   */
  shouldContinue?: ContinueDecision;
  /** Injectable id generator for log entries; defaults to a random UUID. */
  idFactory?: IdFactory;
}

/** Per-run options (mirrors the CLI's `sessionRunner.run({ taskLabel })`). */
export interface RunOptions {
  /** Task label associated with the session's work blocks, or `null`. */
  taskLabel?: string | null;
}

/** Default 1 Hz tick interval. */
const DEFAULT_TICK_MS = 1000;

/** Real-timer-backed wait used when no deterministic wait is injected. */
const defaultWait: WaitFn = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** The outcome of running a single timed phase to its conclusion. */
type PhaseOutcome = "completed" | "cancelled";

/** Result of {@link SessionRunner.runPhase}. */
interface PhaseRun {
  outcome: PhaseOutcome;
  /** The phase's final timer state (carries start time + pause math). */
  timer: TimerState;
  /** Wall-clock time (epoch ms) at which the phase ended. */
  endedAtMs: number;
}

/**
 * Drives the work/break cycle loop using only injected adapters and the pure
 * domain core, so it is fully exercisable with in-memory fakes.
 */
export class SessionRunner {
  private readonly clock: Clock;
  private readonly renderer: TerminalRenderer;
  private readonly notifier: Notifier;
  private readonly sound: SoundPlayer;
  private readonly logStore: LogStore;
  private readonly control: ControlChannel;
  private readonly config: Config;
  private readonly wait: WaitFn;
  private readonly tickMs: number;
  private readonly shouldContinue: ContinueDecision;
  private readonly idFactory?: IdFactory;

  constructor(options: SessionRunnerOptions) {
    this.clock = options.clock;
    this.renderer = options.renderer;
    this.notifier = options.notifier;
    this.sound = options.sound;
    this.logStore = options.logStore;
    this.control = options.control;
    this.config = options.config;
    this.wait = options.wait ?? defaultWait;
    this.tickMs = options.tickMs ?? DEFAULT_TICK_MS;
    this.shouldContinue = options.shouldContinue ?? (() => true);
    this.idFactory = options.idFactory;
  }

  /**
   * Run the cycle loop until the session is cancelled or the user declines to
   * continue at a break boundary.
   *
   * Each iteration: begin a work block (Requirement 1.1) and run it to
   * completion or cancellation. On completion, fire the work-ended
   * notification + sound (Requirement 3.1) and append exactly one work log
   * entry (Requirements 4.1); on cancellation, stop immediately without logging
   * the in-progress block (Requirements 4.3, 7.3). After a completed work
   * block, schedule the next break via the {@link CycleScheduler}, run it (no
   * log is ever written for a break — Requirement 4.4), fire the break-ended
   * notification + sound (Requirement 3.2), then consult the continue decision:
   * declining ends the session cleanly (Requirement 6.5) while continuing loops
   * back into the next work block (Requirement 6.3).
   */
  async run(runOptions: RunOptions = {}): Promise<SessionResult> {
    const taskLabel = runOptions.taskLabel ?? null;
    let completedInCycle = 0;
    let completedWorkBlocks = 0;
    let endReason: SessionEndReason = "cancelled";

    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        // --- Work phase -----------------------------------------------------
        const work = await this.runPhase(
          beginWork(this.config.workMs, this.clock.now()),
        );
        if (work.outcome === "cancelled") {
          // Req 4.3 / 7.3: cancelling does not log the in-progress work block.
          endReason = "cancelled";
          break;
        }

        // Req 3.1: work block complete — notify + sound at the boundary.
        await this.fireBoundary(workEndedNotification(taskLabel));

        // Req 4.1 / 4.2: append exactly one entry for the completed work block.
        await this.logStore.append(
          buildWorkLogEntry(
            {
              timer: work.timer,
              endedAtMs: work.endedAtMs,
              taskLabel,
            },
            this.idFactory,
          ),
        );
        completedWorkBlocks += 1;

        // Req 6.1 / 6.2: decide the break that follows this work block, then
        // advance the in-cycle counter (resetting after a long break).
        const breakPhase: Phase = nextBreak({
          completedInCycle,
          cycleLength: this.config.cycleLength,
          config: this.config,
        });
        completedInCycle = advanceCycle(
          completedInCycle,
          this.config.cycleLength,
        );

        // --- Break phase ----------------------------------------------------
        const brk = await this.runPhase(
          beginPhase(breakPhase, this.clock.now()),
        );
        if (brk.outcome === "cancelled") {
          // Breaks are never logged; cancelling simply stops the session.
          endReason = "cancelled";
          break;
        }

        // Req 3.2: break complete — notify + sound. No log entry (Req 4.4).
        await this.fireBoundary(breakEndedNotification(taskLabel));

        // Req 6.5 / 6.3: prompt to continue at the break boundary.
        const keepGoing = await this.shouldContinue();
        if (!keepGoing) {
          endReason = "declined";
          break;
        }
      }
    } finally {
      // Leave the terminal clean once the session ends.
      this.renderer.clear();
    }

    return { status: "ended", endReason, completedWorkBlocks };
  }

  /**
   * Run a single timed phase to completion or cancellation.
   *
   * Each tick: drain one pending control command, recompute remaining time
   * from the timer, and either finish (when the timer is complete) or render
   * the `MM:SS` countdown and sleep one tick. Pause/resume fold into the pure
   * timer state so a paused block holds its remaining time constant (Req 2.4,
   * 7.1, 7.2, 7.5); a cancel ends the phase immediately (Req 7.3). Rendering
   * once per tick yields the 1 Hz refresh (Req 2.1).
   */
  private async runPhase(initialTimer: TimerState): Promise<PhaseRun> {
    let timer = initialTimer;

    // eslint-disable-next-line no-constant-condition
    while (true) {
      const cmd = this.control.poll();
      if (cmd === "cancel") {
        return { outcome: "cancelled", timer, endedAtMs: this.clock.now() };
      }
      if (cmd === "pause") {
        timer = pause(timer, this.clock.now());
      } else if (cmd === "resume") {
        timer = resume(timer, this.clock.now());
      }

      const now = this.clock.now();
      if (isComplete(timer, now)) {
        return { outcome: "completed", timer, endedAtMs: now };
      }

      this.renderer.renderCountdown(formatMMSS(remainingMs(timer, now)));
      await this.wait(this.tickMs);
    }
  }

  /**
   * Fire a phase-boundary notification and the audible cue exactly once each.
   *
   * Per the design's Error Handling table, a failing notification or sound
   * backend must not crash or stop the loop, so failures are swallowed here.
   */
  private async fireBoundary(text: {
    title: string;
    message: string;
  }): Promise<void> {
    await Promise.allSettled([
      this.notifier.notify(text.title, text.message),
      this.sound.play(),
    ]);
  }
}
