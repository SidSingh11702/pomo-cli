/**
 * Adapter interfaces for all side effects in the `pomo` CLI.
 *
 * The domain core and the `SessionRunner` depend only on these interfaces, so
 * the cycle loop and scheduling logic can be exercised with in-memory fakes.
 * Concrete implementations live alongside this file under `src/adapters/`.
 */

import type { Config, LogEntry } from "../types.js";

/** Source of the current wall-clock time. */
export interface Clock {
  /** Returns the current time as epoch milliseconds. */
  now(): number;
}

/** Renders the live countdown to the terminal. */
export interface TerminalRenderer {
  /** Rewrites a single countdown line in place. */
  renderCountdown(line: string): void;
  /** Clears the rendered countdown line. */
  clear(): void;
}

/** Fires cross-platform desktop notifications. */
export interface Notifier {
  notify(title: string, message: string): Promise<void>;
}

/** Plays an audible completion cue. */
export interface SoundPlayer {
  play(): Promise<void>;
}

/** Durable store of completed work-block log entries. */
export interface LogStore {
  /** Appends a single entry durably. */
  append(entry: LogEntry): Promise<void>;
  /** Reads all persisted entries. */
  readAll(): Promise<LogEntry[]>;
}

/** Durable store of the persisted configuration. */
export interface ConfigStore {
  /** Reads the persisted config, returning defaults when absent. */
  read(): Promise<Config>;
  /** Writes the config durably. */
  write(config: Config): Promise<void>;
}

/** IPC channel carrying pause/resume/cancel commands to a running session. */
export interface ControlChannel {
  /** Sends a control command to the running session. */
  send(cmd: "pause" | "resume" | "cancel"): Promise<void>;
  /** Returns the next pending command, or `null` when none is queued. */
  poll(): "pause" | "resume" | "cancel" | null;
}
