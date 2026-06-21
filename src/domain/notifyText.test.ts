import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { workEndedNotification, breakEndedNotification } from "./notifyText.js";

describe("notifyText — task label appears in completion notifications", () => {
  // Feature: pomodoro-activity-logger, Property 6: Notification text includes the task label
  it("includes any non-empty task label as a substring of the work- and break-ended messages", () => {
    fc.assert(
      fc.property(
        // Task label: arbitrary NON-EMPTY strings, including Unicode and whitespace.
        fc.string({ unit: "binary", minLength: 1 }),
        (taskLabel) => {
          const workMsg = workEndedNotification(taskLabel).message;
          const breakMsg = breakEndedNotification(taskLabel).message;

          // Both completion notifications surface the label as a substring.
          expect(workMsg.includes(taskLabel)).toBe(true);
          expect(breakMsg.includes(taskLabel)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
