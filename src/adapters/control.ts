/**
 * FileControlChannel — file-backed {@link ControlChannel} IPC plus session-lock
 * management for the `pomo` CLI.
 *
 * The running `start` process owns the session. A second invocation
 * (`pomo pause` / `resume` / `cancel`) writes a command to a small control file
 * in the app's runtime directory; the running session drains pending commands
 * between ticks via {@link FileControlChannel.poll}.
 *
 * Liveness is tracked with a `session.lock` file containing the owning
 * process's PID. Stale-PID detection (`process.kill(pid, 0)`) means a lock left
 * behind by a dead process is treated as "no active session", so a fresh
 * `start` can reclaim it and control verbs correctly report that nothing is
 * running.
 *
 * See design.md "Control channel (pause/resume/cancel IPC)" and the
 * "Stale lock file" row of the Error Handling table.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as path from "node:path";

import type { ControlChannel } from "./interfaces.js";

/** The control commands carried over the channel. */
export type ControlCommand = "pause" | "resume" | "cancel";

/** Default file name for the lock file within the runtime directory. */
const LOCK_FILE_NAME = "session.lock";
/** Default file name for the control command file within the runtime directory. */
const CONTROL_FILE_NAME = "control";

/** The set of valid control commands, used to filter malformed input. */
const VALID_COMMANDS: ReadonlySet<string> = new Set<ControlCommand>([
  "pause",
  "resume",
  "cancel",
]);

/**
 * File-backed {@link ControlChannel}.
 *
 * Both the lock and control file paths are derived from an injected runtime
 * directory (or supplied explicitly) so tests can point the channel at a temp
 * directory and so the CLI can resolve an OS-appropriate app-data directory at
 * startup.
 */
export class FileControlChannel implements ControlChannel {
  private readonly lockPath: string;
  private readonly controlPath: string;

  /**
   * @param runtimeDir Directory holding the `session.lock` and control files.
   * @param options Optional explicit overrides for the lock/control paths.
   */
  constructor(
    private readonly runtimeDir: string,
    options?: { lockPath?: string; controlPath?: string },
  ) {
    this.lockPath = options?.lockPath ?? path.join(runtimeDir, LOCK_FILE_NAME);
    this.controlPath =
      options?.controlPath ?? path.join(runtimeDir, CONTROL_FILE_NAME);
  }

  /**
   * Sends a control command to the running session by appending a line to the
   * control file. Appending preserves any commands already queued but not yet
   * drained by the session.
   */
  async send(cmd: ControlCommand): Promise<void> {
    mkdirSync(this.runtimeDir, { recursive: true });
    appendFileSync(this.controlPath, `${cmd}\n`, "utf8");
  }

  /**
   * Returns the next pending command, or `null` when none is queued.
   *
   * The first valid command is removed from the control file and returned;
   * the remaining commands are written back so subsequent polls observe them
   * in FIFO order. Malformed lines are discarded. When the file does not exist
   * or holds no valid commands, `null` is returned.
   */
  poll(): ControlCommand | null {
    let raw: string;
    try {
      raw = readFileSync(this.controlPath, "utf8");
    } catch (err) {
      if (isNotFound(err)) {
        return null;
      }
      throw err;
    }

    const commands = raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line): line is ControlCommand => VALID_COMMANDS.has(line));

    if (commands.length === 0) {
      // Nothing actionable left; clear any residual malformed content.
      rmSync(this.controlPath, { force: true });
      return null;
    }

    const [next, ...rest] = commands;
    if (rest.length === 0) {
      rmSync(this.controlPath, { force: true });
    } else {
      writeFileSync(this.controlPath, `${rest.join("\n")}\n`, "utf8");
    }
    return next;
  }

  /**
   * Acquires the session lock for the current process.
   *
   * Returns `true` and writes this process's PID to the lock file when no live
   * session already owns it (including when only a stale lock from a dead
   * process is present, which is cleared first). Returns `false` when a live
   * session already holds the lock.
   */
  acquireLock(): boolean {
    if (this.isSessionLive()) {
      return false;
    }
    // Any remaining lock is stale (its owner is dead); clear it along with
    // leftover control commands so the new session starts clean.
    this.releaseLock();
    mkdirSync(this.runtimeDir, { recursive: true });
    writeFileSync(this.lockPath, `${process.pid}\n`, "utf8");
    return true;
  }

  /**
   * Releases the session lock and discards any pending control commands.
   *
   * Safe to call when no lock is held; missing files are ignored.
   */
  releaseLock(): void {
    rmSync(this.lockPath, { force: true });
    rmSync(this.controlPath, { force: true });
  }

  /**
   * Returns `true` when a live session currently owns the lock.
   *
   * A missing lock file means no session. When a lock is present, its PID is
   * checked with `process.kill(pid, 0)`: a dead PID (`ESRCH`) or an
   * unparseable lock is treated as "no active session", while a live PID — or
   * one owned by another user (`EPERM`) — counts as an active session.
   */
  isSessionLive(): boolean {
    const pid = this.readLockPid();
    if (pid === null) {
      return false;
    }
    return isProcessAlive(pid);
  }

  /**
   * Reads and parses the PID stored in the lock file, or `null` when the lock
   * is absent or its contents are not a valid positive integer.
   */
  private readLockPid(): number | null {
    if (!existsSync(this.lockPath)) {
      return null;
    }
    let raw: string;
    try {
      raw = readFileSync(this.lockPath, "utf8");
    } catch (err) {
      if (isNotFound(err)) {
        return null;
      }
      throw err;
    }
    const pid = Number.parseInt(raw.trim(), 10);
    if (!Number.isInteger(pid) || pid <= 0) {
      return null;
    }
    return pid;
  }
}

/**
 * Returns `true` when a process with the given PID is alive.
 *
 * Uses the signal-0 probe: `process.kill(pid, 0)` performs the permission/
 * existence checks without delivering a signal. `ESRCH` means the process does
 * not exist (stale); `EPERM` means it exists but is owned by another user, so
 * it still counts as alive.
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Returns `true` when an error represents a missing file (`ENOENT`). */
function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as NodeJS.ErrnoException).code === "ENOENT"
  );
}
