/**
 * NodeNotifier — concrete {@link Notifier} backed by `node-notifier`.
 *
 * Fires cross-platform desktop notifications and requests the platform's
 * built-in notification sound (`sound: true`) so a completing block/break is
 * both seen and heard. The session loop must keep running even when the
 * notification backend is unavailable, so any failure is caught, logged as a
 * warning, and swallowed — `notify` never rejects.
 *
 * See design.md "Adapters (side effects, behind interfaces)" and the Error
 * Handling row: "Notification/sound backend unavailable → log a warning and
 * continue the session — a missing notification must not crash or stop the
 * timer loop."
 */

import notifier from "node-notifier";

import type { Notifier } from "./interfaces.js";

/**
 * Notification options accepted by `node-notifier`'s cross-platform entry
 * point. The base type omits `sound`, which is supported by the platform
 * backends (Notification Center, notify-send, toaster), so we widen it here to
 * request the built-in sound without losing type safety on the common fields.
 */
interface NotifyOptions {
  title: string;
  message: string;
  sound: boolean;
}

/** {@link Notifier} implementation that delegates to `node-notifier`. */
export class NodeNotifier implements Notifier {
  /**
   * Fires a desktop notification with the platform's built-in sound. Never
   * rejects: backend failures are logged as warnings so the timer loop
   * continues uninterrupted.
   */
  async notify(title: string, message: string): Promise<void> {
    const options: NotifyOptions = { title, message, sound: true };
    try {
      await new Promise<void>((resolve) => {
        notifier.notify(options, (err) => {
          if (err) {
            console.warn(
              `pomo: desktop notification failed: ${err.message}`,
            );
          }
          // Resolve regardless of error — a missing notification must not
          // crash or stop the session.
          resolve();
        });
      });
    } catch (err) {
      // Defensive: a synchronous throw from the backend (e.g. spawn failure)
      // must also be swallowed.
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`pomo: desktop notification failed: ${reason}`);
    }
  }
}

/** Shared default {@link NodeNotifier} instance. */
export const desktopNotifier: Notifier = new NodeNotifier();
