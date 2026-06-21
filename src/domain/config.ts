/**
 * ConfigValidator — pure configuration defaults and update validation.
 *
 * This module owns the documented default configuration and the pure
 * `applyUpdate` routine that merges a partial user-supplied update onto an
 * existing {@link Config}. Each provided field is validated; on any invalid
 * field the update is rejected and the existing configuration is left
 * unchanged. No I/O is performed here — persistence lives in the ConfigStore
 * adapter.
 */

import type { Config, ConfigInput, Result } from "../types.js";

/**
 * Documented default configuration used when no value has been set:
 * work 25m, short break 5m, long break 15m, cycle length 4.
 */
export const DEFAULTS: Config = {
  workMs: 25 * 60 * 1000,
  shortBreakMs: 5 * 60 * 1000,
  longBreakMs: 15 * 60 * 1000,
  cycleLength: 4,
};

/** Construct a successful {@link Result}. */
function ok<T>(value: T): Result<T, string> {
  return { ok: true, value };
}

/** Construct a failed {@link Result}. */
function err(reason: string): Result<Config, string> {
  return { ok: false, error: reason };
}

/**
 * Returns `true` when `value` is a positive, finite number.
 *
 * Rejects non-numeric values (`NaN`), `Infinity`, zero, and negatives so that
 * durations and cycle lengths are always usable, positive quantities.
 */
function isPositiveFinite(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** The configuration fields subject to positive-value validation. */
const VALIDATED_FIELDS: ReadonlyArray<keyof ConfigInput> = [
  "workMs",
  "shortBreakMs",
  "longBreakMs",
  "cycleLength",
];

/**
 * Merge a partial `update` onto an existing `current` configuration,
 * validating each provided field.
 *
 * Every field present in `update` must be a positive, finite number
 * (durations in milliseconds and the cycle length N). If any provided field
 * is invalid, the update is rejected with an `Err(reason)` naming the
 * offending field and `current` is left unchanged. On success, returns
 * `Ok(newConfig)` equal to `current` with the provided fields replaced.
 *
 * @param current The existing configuration (unchanged on failure).
 * @param update A subset of configuration fields to apply.
 */
export function applyUpdate(
  current: Config,
  update: Partial<ConfigInput>,
): Result<Config, string> {
  for (const field of VALIDATED_FIELDS) {
    const value = update[field];
    if (value === undefined) {
      continue;
    }
    if (!isPositiveFinite(value)) {
      return err(`${field} must be a positive number (received ${String(value)})`);
    }
  }

  return ok<Config>({ ...current, ...update });
}
