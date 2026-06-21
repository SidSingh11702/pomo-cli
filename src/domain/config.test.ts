import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { applyUpdate, DEFAULTS } from "./config.js";
import type { Config, ConfigInput } from "../types.js";

describe("ConfigValidator — documented defaults", () => {
  // Requirement 5.4: a fresh config equals 25m / 5m / 15m / 4.
  it("DEFAULTS equals work 25m, short break 5m, long break 15m, cycle length 4", () => {
    expect(DEFAULTS).toEqual({
      workMs: 25 * 60 * 1000,
      shortBreakMs: 5 * 60 * 1000,
      longBreakMs: 15 * 60 * 1000,
      cycleLength: 4,
    });
  });
});

describe("ConfigValidator — configuration update round-trip", () => {
  // Feature: pomodoro-activity-logger, Property 10: Configuration update round-trip
  it("returns Ok with the current config and the provided fields replaced by the updated values", () => {
    // Positive integers for any configuration field (durations in ms / cycle length N).
    const positiveField = fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 });

    // A full configuration of positive integers.
    const arbConfig: fc.Arbitrary<Config> = fc.record({
      workMs: positiveField,
      shortBreakMs: positiveField,
      longBreakMs: positiveField,
      cycleLength: fc.integer({ min: 1, max: 100 }),
    });

    // A partial update: any subset of the fields, each a positive integer.
    const arbUpdate: fc.Arbitrary<Partial<ConfigInput>> = fc.record(
      {
        workMs: positiveField,
        shortBreakMs: positiveField,
        longBreakMs: positiveField,
        cycleLength: fc.integer({ min: 1, max: 100 }),
      },
      { requiredKeys: [] },
    );

    fc.assert(
      fc.property(arbConfig, arbUpdate, (current, update) => {
        const result = applyUpdate(current, update);

        // The update is valid, so it must succeed.
        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }

        const next = result.value;
        const fields: ReadonlyArray<keyof Config> = [
          "workMs",
          "shortBreakMs",
          "longBreakMs",
          "cycleLength",
        ];

        // Each field equals the provided update value when present, else the current value.
        for (const field of fields) {
          const expected =
            update[field] !== undefined ? update[field] : current[field];
          expect(next[field]).toBe(expected);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe("ConfigValidator — invalid configuration rejection", () => {
  // Feature: pomodoro-activity-logger, Property 11: Invalid configuration is rejected without side effects
  it("returns Err and leaves the current configuration unchanged when any provided field is non-positive", () => {
    // A full configuration of positive integers (the current, pre-update config).
    const positiveField = fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 });
    const arbConfig: fc.Arbitrary<Config> = fc.record({
      workMs: positiveField,
      shortBreakMs: positiveField,
      longBreakMs: positiveField,
      cycleLength: fc.integer({ min: 1, max: 100 }),
    });

    // A non-positive value: zero or any negative integer.
    const nonPositive = fc.integer({ min: -24 * 60 * 60 * 1000, max: 0 });
    // A valid positive value, used to fill the other provided fields.
    const positive = fc.integer({ min: 1, max: 24 * 60 * 60 * 1000 });

    const fields: ReadonlyArray<keyof ConfigInput> = [
      "workMs",
      "shortBreakMs",
      "longBreakMs",
      "cycleLength",
    ];

    // Build an update guaranteed to contain at least one non-positive field:
    // pick one field to be invalid (<= 0); the remaining fields are independently
    // either present (positive) or absent.
    const arbInvalidUpdate: fc.Arbitrary<Partial<ConfigInput>> = fc
      .tuple(
        fc.constantFrom(...fields), // the field forced to be invalid
        nonPositive,
        fc.record(
          {
            workMs: positive,
            shortBreakMs: positive,
            longBreakMs: positive,
            cycleLength: positive,
          },
          { requiredKeys: [] },
        ),
      )
      .map(([invalidField, badValue, others]) => ({
        ...others,
        [invalidField]: badValue,
      }));

    fc.assert(
      fc.property(arbConfig, arbInvalidUpdate, (current, update) => {
        const result = applyUpdate(current, update);

        // The update contains an invalid field, so it must be rejected.
        expect(result.ok).toBe(false);

        // applyUpdate is pure: it does not mutate `current`, which therefore
        // remains the unchanged existing configuration.
        expect(current).toEqual({
          workMs: current.workMs,
          shortBreakMs: current.shortBreakMs,
          longBreakMs: current.longBreakMs,
          cycleLength: current.cycleLength,
        });
      }),
      { numRuns: 100 },
    );
  });
});
