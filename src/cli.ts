/**
 * CLI layer — the commander-based `pomo` program and its subcommands.
 *
 * This module wires the pure domain core and the side-effecting adapters into
 * the `pomo <verb>` command surface described in the design document's "CLI
 * Layer" section:
 *
 *   - `pomo start [task]` — acquire the session lock and run the SessionRunner
 *     (refusing when a live session already holds the lock; Req 1.1/1.2/1.3).
 *   - `pomo pause|resume|cancel` — send a control command to the running
 *     session, or report "No active session." when none is live (Req 7.4).
 *   - `pomo log` — render today's completed work blocks (Req 8.1/8.2/8.3), with
 *     a clear empty-state message when nothing has been logged today (Req 8.4).
 *   - `pomo config --work|--short-break|--long-break|--cycle` — validate and
 *     persist configuration updates, leaving config unchanged on an invalid
 *     value (Req 5.1/5.2/5.3/5.5).
 *
 * No business logic lives here: each command action is a thin wrapper around an
 * exported handler that takes its dependencies as a {@link CliDeps} record. The
 * handlers and {@link buildProgram} accept injected stores, control channel,
 * output/exit functions, and a SessionRunner factory so they can be unit-tested
 * without real I/O or `process.exit`. See design.md "CLI Layer" and the Error
 * Handling table.
 *
 * Security note: `pomo` is a local, single-user CLI. Its IPC is file-based
 * (a control file + a `session.lock` under the app-data directory); it opens no
 * network sockets and exposes no remote endpoints.
 */

import { Command } from "commander";
import * as os from "node:os";
import * as path from "node:path";

import type {
  Clock,
  ConfigStore,
  ControlChannel,
  LogStore,
  Notifier,
  SoundPlayer,
  TerminalRenderer,
} from "./adapters/interfaces.js";
import type { Config, ConfigInput, DayReport } from "./types.js";
import {
  SessionRunner,
  type RunOptions,
  type SessionResult,
  type SessionRunnerOptions,
} from "./session/runner.js";
import {
  FileControlChannel,
  type ControlCommand,
} from "./adapters/control.js";
import { JsonLogStore } from "./adapters/logStore.js";
import { FileConfigStore } from "./adapters/configStore.js";
import { systemClock } from "./adapters/clock.js";
import { terminalRenderer } from "./adapters/renderer.js";
import { desktopNotifier } from "./adapters/notifier.js";
import { systemSoundPlayer } from "./adapters/sound.js";
import { applyUpdate } from "./domain/config.js";
import { reportForDay } from "./domain/logQuery.js";
import { renderLogReport } from "./domain/format.js";

/** Number of milliseconds in a minute, for the config minutes↔ms conversion. */
const MS_PER_MINUTE = 60_000;

/** Program version reported by `pomo --version`. */
const VERSION = "0.1.0";

/**
 * Session-lock surface the CLI needs beyond the base {@link ControlChannel}.
 *
 * `start` uses these to detect a live session and claim/release the lock; the
 * concrete {@link FileControlChannel} implements them, and tests can supply a
 * lightweight fake.
 */
export interface SessionLock {
  /** Claims the lock for this process; returns `false` when a session is live. */
  acquireLock(): boolean;
  /** Releases the lock and discards any pending control commands. */
  releaseLock(): void;
  /** Returns `true` when a live session currently owns the lock. */
  isSessionLive(): boolean;
}

/** A control channel that also manages the session lock. */
export type ControlChannelWithLock = ControlChannel & SessionLock;

/** Minimal view of a {@link SessionRunner} the CLI drives. */
export interface SessionRunnerLike {
  run(options?: RunOptions): Promise<SessionResult>;
}

/** Factory that builds a session runner from resolved options (injectable). */
export type RunnerFactory = (options: SessionRunnerOptions) => SessionRunnerLike;

/**
 * All dependencies the CLI handlers need. Every side effect is injected so the
 * handlers run fully in-memory under test.
 */
export interface CliDeps {
  /** Control channel + session lock used by `start` and the control verbs. */
  control: ControlChannelWithLock;
  /** Durable log store read by `log` and written by the session runner. */
  logStore: LogStore;
  /** Durable config store read/written by `config` and read by `start`. */
  configStore: ConfigStore;
  /** Wall-clock source; also used to resolve "today" for `log`. */
  clock: Clock;
  /** Countdown renderer handed to the session runner. */
  renderer: TerminalRenderer;
  /** Desktop notifier handed to the session runner. */
  notifier: Notifier;
  /** Sound player handed to the session runner. */
  sound: SoundPlayer;
  /** Writes a line to standard output. */
  output: (line: string) => void;
  /** Writes a line to standard error. */
  errorOutput: (line: string) => void;
  /** Terminates the process with an exit code (a no-op stub under test). */
  exit: (code: number) => void;
  /** IANA time zone used to resolve the local calendar day for `log`. */
  timeZone: string;
  /** Builds the session runner; defaults to a real {@link SessionRunner}. */
  createRunner: RunnerFactory;
}

/** Parsed options for the `config` subcommand (raw strings from commander). */
export interface ConfigOptions {
  work?: string;
  shortBreak?: string;
  longBreak?: string;
  cycle?: string;
}

/**
 * Handle `pomo start [task]`.
 *
 * Refuses with "A session is already running." and a non-zero exit when a live
 * session lock exists (Req 1.3). Otherwise it acquires the lock, reads the
 * resolved configuration, builds a {@link SessionRunner} with the real adapters,
 * runs it with the optional task label (Req 1.1/1.2), and always releases the
 * lock when the session ends.
 */
export async function handleStart(
  deps: CliDeps,
  taskLabel: string | null,
): Promise<void> {
  if (deps.control.isSessionLive()) {
    deps.errorOutput("A session is already running.");
    deps.exit(1);
    return;
  }

  deps.control.acquireLock();
  try {
    const config = await deps.configStore.read();
    const runner = deps.createRunner({
      clock: deps.clock,
      renderer: deps.renderer,
      notifier: deps.notifier,
      sound: deps.sound,
      logStore: deps.logStore,
      control: deps.control,
      config,
    });
    await runner.run({ taskLabel });
  } finally {
    deps.control.releaseLock();
  }
}

/**
 * Handle a control verb (`pause` / `resume` / `cancel`).
 *
 * When no session is live, reports "No active session." and exits non-zero
 * without changing any state (Req 7.4). Otherwise it forwards the command to
 * the running session over the control channel.
 */
export async function handleControl(
  deps: CliDeps,
  cmd: ControlCommand,
): Promise<void> {
  if (!deps.control.isSessionLive()) {
    deps.errorOutput("No active session.");
    deps.exit(1);
    return;
  }
  await deps.control.send(cmd);
}

/**
 * Handle `pomo log`.
 *
 * Reads all persisted entries, builds today's report in the configured local
 * time zone (Req 8.1/8.5), and prints each entry's start time, duration, and
 * task label plus the day's totals (Req 8.2/8.3). When nothing was logged
 * today, prints a clear empty-state message with zero totals (Req 8.4).
 */
export async function handleLog(deps: CliDeps): Promise<void> {
  const entries = await deps.logStore.readAll();
  const today = localDayString(deps.clock.now(), deps.timeZone);
  const report = reportForDay(entries, today, deps.timeZone);
  deps.output(formatReport(report));
}

/**
 * Handle `pomo config` with `--work` / `--short-break` / `--long-break` (all in
 * minutes) and `--cycle` (a count).
 *
 * Reads the current config, converts the supplied minutes to milliseconds, and
 * validates the merged update. On success it persists the new config and prints
 * it (Req 5.1/5.2/5.3); on an invalid value it reports the offending field and
 * leaves the persisted config unchanged (Req 5.5).
 */
export async function handleConfig(
  deps: CliDeps,
  opts: ConfigOptions,
): Promise<void> {
  const current = await deps.configStore.read();

  const update: Partial<ConfigInput> = {};
  if (opts.work !== undefined) update.workMs = minutesToMs(opts.work);
  if (opts.shortBreak !== undefined) {
    update.shortBreakMs = minutesToMs(opts.shortBreak);
  }
  if (opts.longBreak !== undefined) {
    update.longBreakMs = minutesToMs(opts.longBreak);
  }
  if (opts.cycle !== undefined) update.cycleLength = Number(opts.cycle);

  const result = applyUpdate(current, update);
  if (!result.ok) {
    deps.errorOutput(`Invalid configuration: ${result.error}`);
    deps.exit(1);
    return;
  }

  await deps.configStore.write(result.value);
  deps.output(formatConfig(result.value));
}

/**
 * Build the commander {@link Command} for the `pomo` program with all
 * subcommands wired to the exported handlers via the injected {@link CliDeps}.
 *
 * Returned rather than executed so tests can `parseAsync` arbitrary argv with
 * fake dependencies.
 */
export function buildProgram(deps: CliDeps): Command {
  const program = new Command();
  program
    .name("pomo")
    .description("Run Pomodoro sessions and automatically log completed work blocks")
    .version(VERSION);

  program
    .command("start")
    .argument("[task]", "optional task label for the session")
    .description("Start a Pomodoro session")
    .action(async (task?: string) => {
      await handleStart(deps, task ?? null);
    });

  program
    .command("pause")
    .description("Pause the active session")
    .action(async () => {
      await handleControl(deps, "pause");
    });

  program
    .command("resume")
    .description("Resume the paused session")
    .action(async () => {
      await handleControl(deps, "resume");
    });

  program
    .command("cancel")
    .description("Cancel the active session without logging the current block")
    .action(async () => {
      await handleControl(deps, "cancel");
    });

  program
    .command("log")
    .description("Show today's completed work blocks")
    .action(async () => {
      await handleLog(deps);
    });

  program
    .command("config")
    .description("View or update durations and cycle length")
    .option("--work <minutes>", "work-block duration in minutes")
    .option("--short-break <minutes>", "short-break duration in minutes")
    .option("--long-break <minutes>", "long-break duration in minutes")
    .option("--cycle <count>", "work blocks per long break")
    .action(async (opts: ConfigOptions) => {
      await handleConfig(deps, opts);
    });

  return program;
}

/**
 * Resolve the OS-appropriate app-data directory for `pomo`'s files
 * (`log.json`, `config.json`, `session.lock`, `control`).
 *
 * Honors `XDG_CONFIG_HOME` on Linux/macOS (defaulting to `~/.config`) and
 * `APPDATA` on Windows.
 */
export function resolveDataDir(): string {
  if (process.platform === "win32") {
    const base =
      process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
    return path.join(base, "pomo");
  }
  const base = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
  return path.join(base, "pomo");
}

/**
 * Build the production {@link CliDeps} from the real adapters, allowing any
 * field to be overridden (used by tests and by the bin entrypoint).
 */
export function defaultDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  const dataDir = resolveDataDir();
  const defaults: CliDeps = {
    control: new FileControlChannel(dataDir),
    logStore: new JsonLogStore(path.join(dataDir, "log.json")),
    configStore: new FileConfigStore(path.join(dataDir, "config.json")),
    clock: systemClock,
    renderer: terminalRenderer,
    notifier: desktopNotifier,
    sound: systemSoundPlayer,
    output: (line) => console.log(line),
    errorOutput: (line) => console.error(line),
    exit: (code) => process.exit(code),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    createRunner: (options) => new SessionRunner(options),
  };
  return { ...defaults, ...overrides };
}

/**
 * Construct the program from real (or overridden) dependencies and parse argv.
 * The bin entrypoint (`src/pomo.ts`) delegates here.
 */
export async function run(
  argv: string[] = process.argv,
  overrides: Partial<CliDeps> = {},
): Promise<void> {
  const deps = defaultDeps(overrides);
  const program = buildProgram(deps);
  await program.parseAsync(argv);
}

/** Convert a minutes string to milliseconds; non-numeric input yields `NaN`. */
function minutesToMs(value: string): number {
  return Number(value) * MS_PER_MINUTE;
}

/** Convert a millisecond duration to minutes for display. */
function msToMinutes(ms: number): number {
  return ms / MS_PER_MINUTE;
}

/**
 * Render a day report for the `log` command, substituting a clear empty-state
 * message (with zero totals) when no work blocks were completed that day.
 */
function formatReport(report: DayReport): string {
  if (report.totalBlocks === 0) {
    return [
      `Log for ${report.date}`,
      "No work blocks completed today.",
      "Total: 0 block(s), 00:00 focused",
    ].join("\n");
  }
  return renderLogReport(report);
}

/** Render the resolved configuration as a human-readable summary. */
function formatConfig(config: Config): string {
  return [
    "Configuration:",
    `  work block:   ${msToMinutes(config.workMs)} min`,
    `  short break:  ${msToMinutes(config.shortBreakMs)} min`,
    `  long break:   ${msToMinutes(config.longBreakMs)} min`,
    `  cycle length: ${config.cycleLength}`,
  ].join("\n");
}

/**
 * Return the local calendar day (`YYYY-MM-DD`) for an epoch-millisecond instant
 * in the given IANA time zone, matching the day-string format used by
 * {@link reportForDay}.
 */
function localDayString(epochMs: number, tz: string): string {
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
