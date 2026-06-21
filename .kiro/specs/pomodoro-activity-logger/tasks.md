# Implementation Plan: Pomodoro Activity Logger

## Overview

This plan builds the `pomo` CLI incrementally, starting from project tooling and shared
type/interface contracts, then the pure domain core (TimerModel, CycleScheduler, Formatter,
ConfigValidator, log-entry construction, LogQuery, notification text), followed by the
side-effecting adapters (LogStore, ConfigStore, Clock, TerminalRenderer, Notifier,
SoundPlayer, ControlChannel), the SessionRunner that orchestrates the cycle loop, and finally
the commander-based CLI that wires everything together.

The 15 correctness properties from the design are implemented as fast-check property tests
(one test per property, minimum 100 iterations, tagged
`// Feature: pomodoro-activity-logger, Property N: ...`), placed next to the module they
validate so failures surface early. Example-based and integration tests from the Testing
Strategy cover the guards, side effects, and the 1 Hz loop.

## Tasks

- [x] 1. Project setup and shared contracts
  - [x] 1.1 Initialize Node + TypeScript project and tooling
    - Create `package.json` with the `pomo` bin entry, and add dependencies: `commander`, `node-notifier`, `uuid`; dev dependencies: `typescript`, `vitest`, `fast-check`, `@types/node`
    - Add `tsconfig.json` and a Vitest config; create the `src/`, `src/domain/`, `src/adapters/` directory layout and a `pomo` entrypoint stub
    - Add `test` and `build` npm scripts (use `vitest --run` for single-run execution)
    - _Requirements: 5.4_

  - [x] 1.2 Define core data models and adapter interfaces
    - Create `src/types.ts` with `Phase`, `Durations`, `Config`, `ConfigInput`, `TimerState`, `SessionState`, `LogEntry`, `DayReport`, and a `Result<T, E>` type
    - Create `src/adapters/interfaces.ts` declaring `Clock`, `TerminalRenderer`, `Notifier`, `SoundPlayer`, `LogStore`, `ConfigStore`, and `ControlChannel`
    - _Requirements: 4.2, 5.1, 5.2, 5.3_

- [x] 2. Implement TimerModel (`src/domain/timer.ts`)
  - [x] 2.1 Implement timer pure functions
    - Implement `beginWork`/timer construction from a configured duration and start clock, plus `remainingMs` (clamped ≥ 0), `pause`, `resume`, and `isComplete` as pure transitions over immutable `TimerState`
    - Compute remaining time as configured duration minus active (non-paused) elapsed time; never produce negative remaining or duration even on backward clock jumps
    - _Requirements: 1.1, 1.4, 2.3, 2.4, 7.1, 7.2, 7.5_

  - [x] 2.2 Write property test for work-block initialization
    - **Property 1: Work block initializes from configured duration**
    - **Validates: Requirements 1.1, 1.4**

  - [x] 2.3 Write property test for completion at zero remaining
    - **Property 4: Completion at zero remaining**
    - **Validates: Requirements 2.3**

  - [x] 2.4 Write property test for paused-interval exclusion
    - **Property 5: Active elapsed time excludes paused intervals**
    - **Validates: Requirements 2.4, 7.1, 7.2, 7.5**

- [x] 3. Implement CycleScheduler (`src/domain/scheduler.ts`)
  - [x] 3.1 Implement scheduler pure functions
    - Implement `nextBreak` (short vs long break based on `completedInCycle` and cycle length N) and `advanceCycle` (counter increment with reset to 0 after a long break)
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 5.3_

  - [x] 3.2 Write property test for cycle cadence and loop ordering
    - **Property 12: Cycle cadence and loop ordering**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 5.3**

- [x] 4. Implement Formatter (`src/domain/format.ts`)
  - [x] 4.1 Implement `formatMMSS` and `renderLogReport`
    - `formatMMSS` returns zero-padded `MM:SS` with seconds in 00–59 for non-negative input; `renderLogReport` renders a `DayReport` including each entry's start time, duration, and task label (when present), plus totals
    - _Requirements: 2.2, 8.2_

  - [x] 4.2 Write property test for MM:SS formatting
    - **Property 3: Countdown renders as well-formed MM:SS**
    - **Validates: Requirements 2.2**

  - [x] 4.3 Write property test for rendered report detail coverage
    - **Property 15: Rendered report contains each entry's details**
    - **Validates: Requirements 8.2**

- [x] 5. Implement ConfigValidator (`src/domain/config.ts`)
  - [x] 5.1 Implement defaults and `applyUpdate`
    - Define `DEFAULTS` (25m / 5m / 15m / 4) and implement `applyUpdate(current, update)` returning `Ok(newConfig)` for positive durations and positive cycle length, or `Err(reason)` leaving `current` unchanged
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_

  - [x] 5.2 Write property test for configuration update round-trip
    - **Property 10: Configuration update round-trip**
    - **Validates: Requirements 5.1, 5.2, 5.3**

  - [x] 5.3 Write property test for invalid-config rejection
    - **Property 11: Invalid configuration is rejected without side effects**
    - **Validates: Requirements 5.5**

  - [x] 5.4 Write unit test for documented defaults
    - Assert a fresh config equals 25m / 5m / 15m / 4
    - _Requirements: 5.4_

- [x] 6. Implement log-entry construction and LogQuery
  - [x] 6.1 Implement completed-work-block to `LogEntry` builder (`src/domain/logEntry.ts`)
    - Build a `LogEntry` from a completed work block: generate `id`, set `kind: "work"`, carry `taskLabel` (or `null`), `startedAtMs`, `endedAtMs`, and `durationMs` equal to active (non-paused) elapsed work time
    - _Requirements: 1.2, 4.2_

  - [x] 6.2 Write property test for task-label propagation
    - **Property 2: Task label propagates to the log entry**
    - **Validates: Requirements 1.2**

  - [x] 6.3 Write property test for log-entry field consistency
    - **Property 8: Log entry fields are consistent**
    - **Validates: Requirements 4.2**

  - [x] 6.4 Implement `LogQuery.reportForDay` (`src/domain/logQuery.ts`)
    - Filter entries to a target local calendar day and summarize into a `DayReport` (`entries`, `totalBlocks`, `totalFocusedMs`)
    - _Requirements: 8.1, 8.3, 8.5_

  - [x] 6.5 Write property test for today's-log filtering
    - **Property 13: Today's log returns exactly the on-day entries**
    - **Validates: Requirements 8.1, 8.5**

  - [x] 6.6 Write property test for day-report aggregation
    - **Property 14: Day report aggregates correctly**
    - **Validates: Requirements 8.3**

- [x] 7. Implement notification text composition (`src/domain/notifyText.ts`)
  - [x] 7.1 Implement pure notification-message builder
    - Compose work-ended / break-ended titles and messages; when a task label is present, include it as a substring of the message
    - _Requirements: 3.4_

  - [x] 7.2 Write property test for notification text
    - **Property 6: Notification text includes the task label**
    - **Validates: Requirements 3.4**

- [x] 8. Checkpoint - Ensure all domain-core tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Implement persistence adapters
  - [x] 9.1 Implement JSON `LogStore` (`src/adapters/logStore.ts`)
    - Implement `append` (atomic temp-file + rename) and `readAll` against the versioned `log.json` format; fail safe on corrupt/unreadable files without overwriting partial data
    - _Requirements: 4.1, 4.5_

  - [x] 9.2 Write property test for log persistence round-trip
    - **Property 9: Log persistence round-trip**
    - **Validates: Requirements 4.5**

  - [x] 9.3 Implement `ConfigStore` (`src/adapters/configStore.ts`)
    - Implement `read` (returning defaults when absent) and `write` (atomic) against the versioned `config.json` format
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 9.4 Write integration test for persistence across restart
    - Append entries via a real JSON store, then read them back from a fresh store instance simulating a process restart
    - _Requirements: 4.5_

- [x] 10. Implement runtime adapters
  - [x] 10.1 Implement `Clock` and `TerminalRenderer` (`src/adapters/clock.ts`, `src/adapters/renderer.ts`)
    - `Clock.now()` returns epoch ms; `TerminalRenderer` rewrites a single countdown line and supports `clear()`
    - _Requirements: 2.1_

  - [x] 10.2 Implement `Notifier` and `SoundPlayer` (`src/adapters/notifier.ts`, `src/adapters/sound.ts`)
    - Wrap `node-notifier` for desktop notifications and play an audible sound (notification built-in sound with `afplay` fallback on macOS); on backend failure, warn and continue without throwing
    - _Requirements: 3.1, 3.2, 3.3_

  - [x] 10.3 Implement `ControlChannel` (`src/adapters/control.ts`)
    - Implement `send` (write pause/resume/cancel to the control file) and `poll`; manage the `session.lock` with stale-PID detection so a dead process is treated as "no active session"
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [x] 10.4 Write optional smoke test for notification + sound delivery
    - End-to-end notification and sound on macOS; not run in CI by default
    - _Requirements: 3.3_

- [x] 11. Implement SessionRunner (`src/session/runner.ts`)
  - [x] 11.1 Implement the cycle-loop orchestration
    - Drive work/break phases via `TimerModel`, render at 1 Hz via the injected `Clock`/`TerminalRenderer`, poll the `ControlChannel` for pause/resume/cancel between ticks, fire notifier + sound at boundaries, append a log entry only on work-block completion, advance the cycle via `CycleScheduler`, and end cleanly when the user declines to continue
    - _Requirements: 1.1, 2.1, 3.1, 3.2, 4.1, 4.3, 4.4, 6.3, 6.5, 7.1, 7.2, 7.3, 7.5_

  - [x] 11.2 Write property test for work-block-only logging
    - **Property 7: Only completed work blocks are logged**
    - **Validates: Requirements 4.1, 4.3, 4.4, 7.3**

  - [x] 11.3 Write unit test for completion side effects
    - With in-memory fakes, assert the notifier and sound player are each invoked once with the expected work-ended / break-ended content
    - _Requirements: 3.1, 3.2_

  - [x] 11.4 Write integration test for 1 Hz refresh
    - With a fake clock and renderer, advancing several seconds triggers one render per second
    - _Requirements: 2.1_

  - [x] 11.5 Write unit test for declining at a break boundary
    - Declining to continue ends the session cleanly (status `ended`) and flushes pending writes
    - _Requirements: 6.5_

- [x] 12. Implement CLI layer and wire commands (`src/cli.ts`)
  - [x] 12.1 Implement the commander program and subcommands
    - Define `start [task]`, `pause`, `resume`, `cancel`, `log`, and `config` (with `--work`, `--short-break`, `--long-break`, `--cycle`); wire `start` to acquire the lock and run `SessionRunner`, control verbs to the `ControlChannel`, `log` to `LogQuery` + `Formatter`, and `config` to `ConfigValidator` + `ConfigStore`; refuse a second `start` when a live session lock exists
    - _Requirements: 1.1, 1.2, 1.3, 5.1, 5.2, 5.3, 7.4, 8.1, 8.2, 8.3_

  - [x] 12.2 Write unit test for concurrent-session refusal
    - `start` with a live lock refuses and reports "A session is already running."
    - _Requirements: 1.3_

  - [x] 12.3 Write unit test for control verbs with no active session
    - `pause`/`resume`/`cancel` with no session report "No active session." and make no state change
    - _Requirements: 7.4_

  - [x] 12.4 Write unit test for the today's-log empty state
    - `pomo log` with no entries today shows the empty-state message and zero totals
    - _Requirements: 8.4_

- [x] 13. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional (tests) and can be skipped for a faster MVP.
- Each task references specific requirements for traceability; property tests reference their design property number.
- Property tests use fast-check, one test per property, minimum 100 iterations, tagged `// Feature: pomodoro-activity-logger, Property N: ...`.
- Checkpoints ensure incremental validation of the domain core and the full system.
- The pure domain core and `SessionRunner` run fully in-memory under test via the injected adapter interfaces.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.1", "4.1", "5.1", "6.1", "6.4", "7.1", "9.1", "9.3", "10.1", "10.2", "10.3"] },
    { "id": 3, "tasks": ["2.2", "2.3", "2.4", "3.2", "4.2", "4.3", "5.2", "5.3", "5.4", "6.2", "6.3", "6.5", "6.6", "7.2", "9.2", "9.4", "10.4", "11.1"] },
    { "id": 4, "tasks": ["11.2", "11.3", "11.4", "11.5", "12.1"] },
    { "id": 5, "tasks": ["12.2", "12.3", "12.4"] }
  ]
}
```
