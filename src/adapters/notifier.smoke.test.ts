/**
 * OPTIONAL end-to-end smoke test for notification + sound delivery.
 *
 * Unlike the in-memory fakes used elsewhere, this exercises the *real*
 * {@link NodeNotifier} and {@link SystemSoundPlayer} adapters: it fires an
 * actual desktop notification and plays an actual system sound on macOS, then
 * asserts both adapters resolve without throwing.
 *
 * This is deliberately NOT run in CI or by a normal `npm test`. It only runs
 * when explicitly opted in via the `POMO_SMOKE=1` environment variable, since
 * it depends on a real desktop session (Notification Center, `afplay`) that is
 * unavailable in headless CI. Run it manually on macOS with:
 *
 *   POMO_SMOKE=1 npm test -- src/adapters/notifier.smoke.test.ts
 *
 * See design.md Testing Strategy → Integration / smoke tests: "Notification +
 * sound delivery end-to-end on macOS (`node-notifier` built-in sound /
 * `afplay`) as a single optional smoke test (Req 3.3) — not run in CI by
 * default."
 *
 * _Requirements: 3.3_
 */

import { describe, it, expect } from "vitest";

import { NodeNotifier } from "./notifier.js";
import { SystemSoundPlayer } from "./sound.js";

/** Only run the smoke test when explicitly opted in. */
const SMOKE_ENABLED = process.env.POMO_SMOKE === "1";

describe.skipIf(!SMOKE_ENABLED)(
  "notification + sound delivery (smoke, macOS)",
  () => {
    it.skipIf(!SMOKE_ENABLED)(
      "fires a real desktop notification and plays a real sound without throwing",
      async () => {
        const notifier = new NodeNotifier();
        const sound = new SystemSoundPlayer();

        // Both adapters are designed to never reject; end-to-end we assert the
        // real backends (Notification Center + afplay) drive them to resolve.
        await expect(
          notifier.notify(
            "pomo smoke test",
            "Work block ended — this is an end-to-end notification smoke test.",
          ),
        ).resolves.toBeUndefined();

        await expect(sound.play()).resolves.toBeUndefined();
      },
    );
  },
);
