/**
 * SystemSoundPlayer — concrete {@link SoundPlayer} for the audible completion
 * cue.
 *
 * The primary audible signal is the notification's own built-in sound, which
 * {@link NodeNotifier} requests via `sound: true`. This player adds a macOS
 * fallback: it invokes `afplay` on a bundled system sound so there is still an
 * audible cue even when the notification sound is suppressed (Do Not Disturb,
 * muted Notification Center, etc.). On platforms without `afplay` the built-in
 * notification sound is the only cue and {@link play} is a no-op.
 *
 * Per design.md Error Handling, a sound-backend failure must never crash or
 * stop the timer loop: failures fall back silently (logged at warning level)
 * and {@link play} never rejects.
 */

import { spawn } from "node:child_process";

import type { SoundPlayer } from "./interfaces.js";

/** Default macOS system sound used for the audible completion cue. */
const MACOS_SOUND_FILE = "/System/Library/Sounds/Glass.aiff";

/** {@link SoundPlayer} that plays a system sound via `afplay` on macOS. */
export class SystemSoundPlayer implements SoundPlayer {
  private readonly platform: NodeJS.Platform;
  private readonly soundFile: string;

  constructor(
    platform: NodeJS.Platform = process.platform,
    soundFile: string = MACOS_SOUND_FILE,
  ) {
    this.platform = platform;
    this.soundFile = soundFile;
  }

  /**
   * Plays the audible completion cue. On macOS this shells out to `afplay`; on
   * other platforms the notification's built-in sound is relied upon and this
   * is a no-op. Never rejects — backend failures are logged and swallowed so
   * the session loop continues.
   */
  async play(): Promise<void> {
    if (this.platform !== "darwin") {
      // The notification's built-in sound is the audible cue elsewhere.
      return;
    }
    try {
      await new Promise<void>((resolve) => {
        const child = spawn("afplay", [this.soundFile], {
          stdio: "ignore",
        });
        child.on("error", (err) => {
          console.warn(`pomo: sound playback failed: ${err.message}`);
          resolve();
        });
        // Resolve on exit regardless of code — a non-zero exit (missing file,
        // etc.) must not stop the session.
        child.on("close", () => resolve());
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`pomo: sound playback failed: ${reason}`);
    }
  }
}

/** Shared default {@link SystemSoundPlayer} instance. */
export const systemSoundPlayer: SoundPlayer = new SystemSoundPlayer();
