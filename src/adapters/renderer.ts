/**
 * TerminalRenderer — concrete renderer for the live countdown line.
 *
 * Rewrites a single line in place by returning the cursor to the start of the
 * line and clearing it before each write (carriage return + `clearLine`), so a
 * 1 Hz countdown updates without scrolling the terminal. {@link clear} wipes the
 * line so subsequent output starts clean.
 *
 * Non-TTY stdout (pipes, redirects, CI) is handled gracefully: cursor controls
 * are unavailable there, so each update is written on its own line and `clear`
 * is a no-op. This keeps the session loop working when output is not a terminal.
 *
 * See design.md "Adapters (side effects, behind interfaces)".
 */

import type { TerminalRenderer } from "./interfaces.js";

/**
 * Minimal subset of `NodeJS.WriteStream` this renderer relies on. Declaring it
 * locally keeps the renderer testable with a plain fake stream.
 */
export interface OutputStream {
  write(chunk: string): boolean;
  readonly isTTY?: boolean;
  /** Present on TTY streams; clears the current line. */
  clearLine?: (dir: -1 | 0 | 1, callback?: () => void) => boolean;
  /** Present on TTY streams; moves the cursor to an absolute column/row. */
  cursorTo?: (x: number, y?: number, callback?: () => void) => boolean;
}

/** {@link TerminalRenderer} that rewrites a single line on a writable stream. */
export class StreamTerminalRenderer implements TerminalRenderer {
  private readonly out: OutputStream;
  /** Tracks whether a countdown line is currently rendered (needs clearing). */
  private hasLine = false;

  constructor(out: OutputStream = process.stdout) {
    this.out = out;
  }

  /** True when the stream supports in-place cursor rewrites. */
  private get isTty(): boolean {
    return (
      this.out.isTTY === true &&
      typeof this.out.cursorTo === "function" &&
      typeof this.out.clearLine === "function"
    );
  }

  /** Rewrites the single countdown line in place. */
  renderCountdown(line: string): void {
    if (this.isTty) {
      this.out.cursorTo!(0);
      this.out.clearLine!(0);
      this.out.write(line);
    } else {
      // No cursor control available: emit each update on its own line so the
      // countdown is still visible in logs, pipes, and CI output.
      this.out.write(`${line}\n`);
    }
    this.hasLine = true;
  }

  /** Clears the rendered countdown line. */
  clear(): void {
    if (!this.hasLine) {
      return;
    }
    if (this.isTty) {
      this.out.cursorTo!(0);
      this.out.clearLine!(0);
    }
    this.hasLine = false;
  }
}

/** Shared default renderer writing to `process.stdout`. */
export const terminalRenderer: TerminalRenderer = new StreamTerminalRenderer();
