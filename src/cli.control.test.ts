/**
 * Example-based unit tests for the control verbs (`pause` / `resume` / `cancel`)
 * when no session is active.
 *
 * Requirement 7.4 (design Error Handling: "pause/resume/cancel with no active
 * session"): each verb SHALL report "No active session.", exit non-zero, and
 * make no state change. "No state change" is observed here as the control
 * channel's `send` never being invoked — the handler must not forward any
 * command to a (non-existent) running session.
 *
 * These run fully in-memory: a fake control channel whose `isSessionLive()`
 * returns `false` and a `send` spy, with stubbed output/exit collectors. See
 * design.md "CLI Layer" and "Test seams".
 */

import { describe, expect, it, vi } from "vitest";
import {
  buildProgram,
  handleControl,
  type CliDeps,
  type ControlChannelWithLock,
} from "./cli.js";
import type { ControlCommand } from "./adapters/control.js";

/**
 * A control channel + lock fake reporting no live session. `send` is a spy so
 * tests can assert it is never called (no state change), and the lock methods
 * track whether they were touched.
 */
function createDeadControl(): ControlChannelWithLock & {
  send: ReturnType<typeof vi.fn>;
  acquireLock: ReturnType<typeof vi.fn>;
  releaseLock: ReturnType<typeof vi.fn>;
} {
  return {
    send: vi.fn(async () => {}),
    poll: () => null,
    isSessionLive: () => false,
    acquireLock: vi.fn(() => true),
    releaseLock: vi.fn(() => {}),
  };
}

/**
 * Build {@link CliDeps} around the dead control channel. Every other dependency
 * is an unused stub: the control verbs short-circuit before touching stores,
 * the runner, or the renderer when no session is live.
 */
function createDeps(): {
  deps: CliDeps;
  control: ReturnType<typeof createDeadControl>;
  outputs: string[];
  errors: string[];
  exitCodes: number[];
} {
  const control = createDeadControl();
  const outputs: string[] = [];
  const errors: string[] = [];
  const exitCodes: number[] = [];

  const unused = () => {
    throw new Error("dependency should not be used for control verbs");
  };

  const deps: CliDeps = {
    control,
    logStore: { append: unused, readAll: unused } as unknown as CliDeps["logStore"],
    configStore: { read: unused, write: unused } as unknown as CliDeps["configStore"],
    clock: { now: () => 0 },
    renderer: { renderCountdown: unused, clear: unused },
    notifier: { notify: unused as unknown as CliDeps["notifier"]["notify"] },
    sound: { play: unused as unknown as CliDeps["sound"]["play"] },
    output: (line) => outputs.push(line),
    errorOutput: (line) => errors.push(line),
    exit: (code) => exitCodes.push(code),
    timeZone: "UTC",
    createRunner: () => {
      throw new Error("createRunner should not be called for control verbs");
    },
  };

  return { deps, control, outputs, errors, exitCodes };
}

const VERBS: ControlCommand[] = ["pause", "resume", "cancel"];

describe("control verbs with no active session (Req 7.4)", () => {
  describe("handleControl", () => {
    for (const verb of VERBS) {
      it(`${verb} reports "No active session.", exits non-zero, and sends nothing`, async () => {
        const { deps, control, outputs, errors, exitCodes } = createDeps();

        await handleControl(deps, verb);

        // Reports the no-active-session message on stderr.
        expect(errors).toEqual(["No active session."]);
        // Exits non-zero.
        expect(exitCodes).toHaveLength(1);
        expect(exitCodes[0]).not.toBe(0);
        // No state change: no command was forwarded to a running session.
        expect(control.send).not.toHaveBeenCalled();
        // Nothing written to standard output.
        expect(outputs).toEqual([]);
      });
    }
  });

  describe("via the commander program", () => {
    for (const verb of VERBS) {
      it(`pomo ${verb} reports "No active session.", exits non-zero, and sends nothing`, async () => {
        const { deps, control, errors, exitCodes } = createDeps();

        const program = buildProgram(deps);
        await program.parseAsync(["node", "pomo", verb]);

        expect(errors).toEqual(["No active session."]);
        expect(exitCodes).toHaveLength(1);
        expect(exitCodes[0]).not.toBe(0);
        expect(control.send).not.toHaveBeenCalled();
      });
    }
  });
});
