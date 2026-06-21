# Design Document

## Overview

The Pomodoro Activity Logger (`pomo`) is a Node + TypeScript CLI that runs the Pomodoro
technique and automatically logs completed work blocks. It runs focused work blocks with a
live terminal countdown, fires cross-platform desktop notifications at block/break
boundaries, auto-logs each completed work block to a durable store, and drives a cycle loop
that schedules short breaks between blocks and a long break after every N blocks.

The design deliberately separates **pure domain logic** (timer math, cycle scheduling,
configuration validation, log filtering and summarization) from **side-effecting adapters**
(the terminal renderer, the notifier, the clock, and the log/config persistence). This split
keeps the scheduling and timing rules testable as pure functions while isolating I/O at the
edges.

### Scope (v1 / Day-1 compromise)

In scope:
- `pomo start [task]`, `pomo pause`, `pomo resume`, `pomo cancel`, `pomo log`, `pomo config`
- Live terminal countdown (1 Hz refresh) and desktop notifications with sound
- Automatic logging of completed work blocks to a durable store
- Configurable durations and cycle length with persisted defaults

Out of scope for v1:
- Live UI polish (rich TUI, color themes, progress bars beyond a simple countdown line)
- Idle detection / auto-pause when the user steps away
- Multi-day reporting and analytics beyond "today's log"
- Syncing across machines

### Key Design Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Language/runtime | Node + TypeScript | Matches stack recommendation; strong typing for domain model |
| Command parser | `commander` | De-facto standard; subcommand ergonomics fit `pomo <verb>` |
| Notifications | `node-notifier` | Cross-platform desktop notifications with built-in sound support |
| Sound | Notification built-in sound; `afplay` fallback on macOS | Lowest-friction audible cue; avoids bundling audio assets |
| Persistence | Flat JSON file (default), `better-sqlite3` optional | A JSON append store is sufficient for single-user, single-machine v1 and keeps zero native-build friction; SQLite is a drop-in behind the same store interface |
| Process model | Single foreground process owns the session | Avoids a daemon; the countdown lives in the running `start` process |
| Control commands | IPC via a control file + signals | `pause`/`resume`/`cancel` from a second terminal talk to the running session through a small control channel |

## Architecture

The system is organized into three layers: a thin CLI layer, a pure domain core, and a set
of side-effecting adapters behind interfaces.

```mermaid
flowchart TD
    subgraph CLI["CLI Layer (commander)"]
        START["pomo start [task]"]
        PAUSE["pomo pause"]
        RESUME["pomo resume"]
        CANCEL["pomo cancel"]
        LOG["pomo log"]
        CONFIG["pomo config"]
    end

    subgraph CORE["Domain Core (pure)"]
        SCHED["CycleScheduler<br/>(next phase, long-break cadence)"]
        TIMER["TimerModel<br/>(remaining time, pause math)"]
        FMT["Formatter<br/>(MM:SS, log rendering)"]
        CFGV["ConfigValidator"]
        LOGQ["LogQuery<br/>(today filter + summary)"]
    end

    subgraph ADAPTERS["Adapters (side effects)"]
        CLOCK["Clock"]
        RENDER["TerminalRenderer"]
        NOTIFY["Notifier (node-notifier)"]
        SOUND["SoundPlayer"]
        STORE["LogStore (JSON/SQLite)"]
        CFGSTORE["ConfigStore"]
        CTRL["ControlChannel<br/>(pause/resume/cancel IPC)"]
    end

    START --> SESSION["SessionRunner"]
    PAUSE --> CTRL
    RESUME --> CTRL
    CANCEL --> CTRL
    LOG --> LOGQ
    CONFIG --> CFGV

    SESSION --> SCHED
    SESSION --> TIMER
    SESSION --> CLOCK
    SESSION --> RENDER
    SESSION --> NOTIFY
    SESSION --> SOUND
    SESSION --> STORE
    SESSION --> CTRL
    CFGV --> CFGSTORE
    LOGQ --> STORE
    RENDER --> FMT
    LOG --> FMT
```

### Session loop

The `SessionRunner` orchestrates the cycle. Each phase (work or break) is driven by the
`TimerModel`, which exposes remaining time as a pure function of elapsed real time and
accumulated pause time. The `CycleScheduler` is a pure function that, given the count of
completed work blocks in the current cycle and the cycle length N, decides the next phase.

```mermaid
sequenceDiagram
    participant U as User
    participant S as SessionRunner
    participant T as TimerModel
    participant N as Notifier/Sound
    participant L as LogStore
    participant C as CycleScheduler

    U->>S: pomo start [task]
    loop until cancelled or declined
        S->>T: begin work block (duration)
        loop each tick (1 Hz)
            S->>T: remaining(now)
            S-->>U: render MM:SS
        end
        S->>N: notify "work block ended" + sound
        S->>L: append completed work-block entry
        S->>C: nextPhase(completedInCycle, N)
        alt long break due
            S->>T: begin long break
        else short break
            S->>T: begin short break
        end
        S-->>U: prompt to continue?
        alt user declines
            S->>S: end session cleanly
        else continue
            S->>N: notify "break ended" + sound
        end
    end
```

## Components and Interfaces

### CLI Layer (`src/cli.ts`)

Uses `commander` to define the `pomo` program and its subcommands. Each subcommand is a thin
wrapper that parses arguments, loads config, and delegates to the domain core or session
runner. No business logic lives here.

```ts
program
  .command("start [task]")
  .description("Start a Pomodoro session")
  .action((task) => sessionRunner.run({ taskLabel: task }));

program.command("pause").action(() => control.send("pause"));
program.command("resume").action(() => control.send("resume"));
program.command("cancel").action(() => control.send("cancel"));
program.command("log").action(() => printTodayLog());
program
  .command("config")
  .option("--work <minutes>", "work block duration")
  .option("--short-break <minutes>")
  .option("--long-break <minutes>")
  .option("--cycle <count>", "work blocks per long break")
  .action((opts) => applyConfig(opts));
```

### Domain Core (pure, no I/O)

#### CycleScheduler (`src/domain/scheduler.ts`)

```ts
type Phase =
  | { kind: "work"; durationMs: number }
  | { kind: "shortBreak"; durationMs: number }
  | { kind: "longBreak"; durationMs: number };

interface SchedulerInput {
  completedInCycle: number; // work blocks completed since last long break
  cycleLength: number;      // N
  config: Durations;
}

// Pure: given the number of work blocks completed in the current cycle,
// decide the break that follows the just-completed work block.
function nextBreak(input: SchedulerInput): Phase; // shortBreak | longBreak

// Pure: returns the completed-in-cycle counter after a work block,
// resetting to 0 when a long break is taken.
function advanceCycle(completedInCycle: number, cycleLength: number): number;
```

#### TimerModel (`src/domain/timer.ts`)

The timer is modeled as immutable state plus pure transitions. Remaining time is computed
from the configured duration minus the accumulated *active* (non-paused) elapsed time.

```ts
interface TimerState {
  durationMs: number;
  startedAtMs: number;        // wall clock at block start
  accumulatedPausedMs: number; // total paused time so far
  pausedAtMs: number | null;  // when current pause began, else null
}

function remainingMs(state: TimerState, nowMs: number): number; // clamped to >= 0
function pause(state: TimerState, nowMs: number): TimerState;
function resume(state: TimerState, nowMs: number): TimerState;
function isComplete(state: TimerState, nowMs: number): boolean;
```

#### Formatter (`src/domain/format.ts`)

```ts
function formatMMSS(remainingMs: number): string; // "MM:SS", non-negative, zero-padded
function renderLogReport(report: DayReport): string;
```

#### ConfigValidator (`src/domain/config.ts`)

```ts
interface Durations {
  workMs: number;
  shortBreakMs: number;
  longBreakMs: number;
}
interface Config extends Durations {
  cycleLength: number;
}

const DEFAULTS: Config; // 25m / 5m / 15m / 4

// Pure: merge a partial update onto an existing config, validating each field.
// Returns Ok(newConfig) or Err(reason); on error the existing config is unchanged.
function applyUpdate(current: Config, update: Partial<ConfigInput>): Result<Config, string>;
```

#### LogQuery (`src/domain/logQuery.ts`)

```ts
interface DayReport {
  date: string;          // local calendar day
  entries: LogEntry[];
  totalBlocks: number;
  totalFocusedMs: number;
}

// Pure: filter entries to a given local day and summarize.
function reportForDay(entries: LogEntry[], day: string, tz: TimeZone): DayReport;
```

### Adapters (side effects, behind interfaces)

```ts
interface Clock { now(): number; }

interface TerminalRenderer {
  renderCountdown(line: string): void; // rewrites a single line
  clear(): void;
}

interface Notifier { notify(title: string, message: string): Promise<void>; }

interface SoundPlayer { play(): Promise<void>; } // node-notifier sound or afplay

interface LogStore {
  append(entry: LogEntry): Promise<void>;
  readAll(): Promise<LogEntry[]>;
}

interface ConfigStore {
  read(): Promise<Config>;
  write(config: Config): Promise<void>;
}

interface ControlChannel {
  send(cmd: "pause" | "resume" | "cancel"): Promise<void>;
  poll(): "pause" | "resume" | "cancel" | null; // session reads pending commands
}
```

The `SessionRunner` depends only on these interfaces plus the domain core, so the loop and
scheduling logic can be exercised with in-memory fakes.

### Control channel (pause/resume/cancel IPC)

The running `start` process owns the session. A second invocation (`pomo pause`) writes a
command to a small control file (or named pipe) in the app's runtime directory; the session
polls this channel between ticks. If no session is active (no live process / stale lock),
control commands report "no active session" and make no state change.

## Data Models

### LogEntry

```ts
interface LogEntry {
  id: string;            // uuid
  taskLabel: string | null;
  startedAtMs: number;   // epoch ms
  endedAtMs: number;     // epoch ms
  durationMs: number;    // endedAtMs - startedAtMs of active work time
  kind: "work";          // only completed work blocks are logged
}
```

### Persisted log file (default JSON store)

```json
{
  "version": 1,
  "entries": [
    {
      "id": "9f3c...",
      "taskLabel": "write design doc",
      "startedAtMs": 1716200000000,
      "endedAtMs": 1716201500000,
      "durationMs": 1500000,
      "kind": "work"
    }
  ]
}
```

The store appends entries atomically (write-to-temp + rename) so a crash mid-write cannot
corrupt the file. With `better-sqlite3`, the same `LogStore` interface is backed by a single
`entries` table; callers are unaffected.

### Config file

```json
{
  "version": 1,
  "workMs": 1500000,
  "shortBreakMs": 300000,
  "longBreakMs": 900000,
  "cycleLength": 4
}
```

### Session state (in-memory, owned by the running process)

```ts
interface SessionState {
  phase: Phase;
  timer: TimerState;
  taskLabel: string | null;
  completedInCycle: number;
  status: "running" | "paused" | "ended";
}
```

### Storage locations

Files live under an OS-appropriate app data directory (e.g. `~/.config/pomo/` on
Linux/macOS): `log.json`, `config.json`, and a `session.lock` / control file for IPC.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties target the pure domain core (timer math, cycle scheduling, configuration,
formatting, log queries). Side-effecting concerns (notification/sound firing, the 1 Hz
refresh, the "already running" / "no active session" guards, empty-state messaging, and
declining to continue) are validated with example and integration tests in the Testing
Strategy rather than property tests.

### Property 1: Work block initializes from configured duration

*For any* valid configuration, beginning a work block at clock time `t` SHALL produce a timer whose start time equals `t` and whose initial remaining time equals the configured work-block duration.

**Validates: Requirements 1.1, 1.4**

### Property 2: Task label propagates to the log entry

*For any* task label, completing a work block started with that label SHALL produce a log entry whose `taskLabel` equals the provided label (and `null` when no label was given).

**Validates: Requirements 1.2**

### Property 3: Countdown renders as well-formed MM:SS

*For any* non-negative remaining-time value, `formatMMSS` SHALL produce a string matching `MM:SS` (zero-padded, seconds in 00–59) that parses back to `floor(remainingMs / 1000)` total seconds.

**Validates: Requirements 2.2**

### Property 4: Completion at zero remaining

*For any* timer, once the active (non-paused) elapsed time is at least the configured duration, `remainingMs` SHALL be clamped to exactly 0 and `isComplete` SHALL be true; while active elapsed is below the duration, `isComplete` SHALL be false and `remainingMs` SHALL be positive.

**Validates: Requirements 2.3**

### Property 5: Active elapsed time excludes paused intervals

*For any* sequence of pause/resume intervals applied to a running timer, the remaining time SHALL equal the configured duration minus the wall-clock elapsed time excluding all paused intervals; consequently remaining time stays constant throughout any pause and resumes from exactly the value it held at the moment of pausing.

**Validates: Requirements 2.4, 7.1, 7.2, 7.5**

### Property 6: Notification text includes the task label

*For any* task label, the composed completion-notification message SHALL contain that label as a substring.

**Validates: Requirements 3.4**

### Property 7: Only completed work blocks are logged

*For any* phase outcome, the Log Store SHALL gain exactly one new work entry when a work block completes, and SHALL gain no entry when a work block is cancelled before completion or when a break completes.

**Validates: Requirements 4.1, 4.3, 4.4, 7.3**

### Property 8: Log entry fields are consistent

*For any* completed work block, the resulting log entry SHALL record its start time, end time, task label, and a `durationMs` equal to its active (non-paused) elapsed work time.

**Validates: Requirements 4.2**

### Property 9: Log persistence round-trip

*For any* list of log entries, appending them to the store and then reading all entries from a fresh store instance SHALL return exactly the entries that were written, preserving every field.

**Validates: Requirements 4.5**

### Property 10: Configuration update round-trip

*For any* current configuration and any update consisting of positive durations and a positive cycle length, applying the update and reading the configuration back SHALL return a configuration equal to the current one with the updated fields replaced by the provided values.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 11: Invalid configuration is rejected without side effects

*For any* current configuration and any update containing a non-positive duration or non-positive cycle length, applying the update SHALL fail and the resulting configuration SHALL equal the current configuration unchanged.

**Validates: Requirements 5.5**

### Property 12: Cycle cadence and loop ordering

*For any* cycle length N ≥ 1 and any number of work blocks completed in sequence, the generated phase sequence SHALL strictly alternate work and break phases, the break following every Nth completed work block SHALL be a long break, all other breaks SHALL be short breaks, and the in-cycle completed-block counter SHALL reset to 0 immediately after each long break.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 5.3**

### Property 13: Today's log returns exactly the on-day entries

*For any* set of log entries spanning arbitrary calendar days and any target day, the day report SHALL contain exactly those entries whose start time falls on the target day in the local time zone, and no others.

**Validates: Requirements 8.1, 8.5**

### Property 14: Day report aggregates correctly

*For any* set of log entries and a target day, the report's `totalBlocks` SHALL equal the count of that day's entries and `totalFocusedMs` SHALL equal the sum of their durations.

**Validates: Requirements 8.3**

### Property 15: Rendered report contains each entry's details

*For any* day report, the rendered output SHALL contain, for every included entry, its start time, its duration, and its task label (when present).

**Validates: Requirements 8.2**

## Error Handling

| Condition | Handling |
| --- | --- |
| `start` while a session is already active (live lock present) | Refuse; print "A session is already running." Exit non-zero. (Req 1.3) |
| `pause`/`resume`/`cancel` with no active session | Print "No active session." Make no state change. Exit non-zero. (Req 7.4) |
| Invalid config value (non-positive / non-numeric) | Reject the update, leave persisted config unchanged, print the offending field and reason. (Req 5.5) |
| Corrupt or unreadable log/config file | Fail safe: never overwrite the existing file with partial data; report a clear error and exit. Writes use temp-file + atomic rename to prevent corruption. |
| Notification/sound backend unavailable | Log a warning and continue the session — a missing notification must not crash or stop the timer loop. Sound failure falls back silently. |
| Clock/time anomalies (NTP jump backwards) | `remainingMs` is clamped to ≥ 0 and computed from monotonic-friendly deltas where possible; never produces negative remaining or negative durations. |
| Stale lock file (process died) | Detect a dead PID and treat as "no active session," allowing a fresh `start`. |
| User declines to continue at a break boundary | End the session cleanly (status `ended`), flush any pending log writes, exit zero. (Req 6.5) |

## Testing Strategy

The feature uses a **dual testing approach**: property-based tests for the universal
properties of the pure domain core, and example/integration tests for specific scenarios,
guards, and side effects.

### Property-based tests

- Library: **fast-check** (with the existing test runner, e.g. Vitest or Jest).
- Each property in the Correctness Properties section is implemented by a **single**
  property-based test.
- Each property test runs a **minimum of 100 iterations**.
- Each test is tagged with a comment referencing its design property, in the format:
  `// Feature: pomodoro-activity-logger, Property {number}: {property_text}`
- Generators:
  - Durations and cycle lengths: positive integers within realistic bounds, plus boundary
    values (1, very large) and — for the invalid-config property — zero and negatives.
  - Task labels: arbitrary strings including empty, Unicode, and whitespace.
  - Pause/resume schedules: random sequences of non-overlapping pause intervals over a block.
  - Log entries: arbitrary timestamps spanning multiple calendar days and time zones.
- Properties 1–15 map directly to the domain modules: timer (1, 4, 5, 8), formatter (3, 15),
  notification text (6), logging/store (7, 9), config (10, 11), scheduler (12), log query
  (2 propagation, 13, 14).

### Example-based unit tests

Cover the deterministic, non-input-varying behaviors:
- `start` refuses a second concurrent session and reports it (Req 1.3).
- `pause`/`resume` with no active session report "no active session" and change nothing (Req 7.4).
- Fresh install yields documented default config: 25m / 5m / 15m / 4 (Req 5.4).
- Empty-state: `pomo log` with no entries today shows the empty-state message and zero totals (Req 8.4).
- Declining to continue at a break boundary ends the session cleanly (Req 6.5).
- On completion, the `SessionRunner` invokes the notifier and sound player once with the
  expected work-ended / break-ended content (Req 3.1, 3.2), using in-memory fakes.

### Integration / smoke tests

- 1 Hz refresh: with a fake clock and renderer, advancing several seconds triggers a render
  per second (Req 2.1).
- Notification + sound delivery end-to-end on macOS (`node-notifier` built-in sound /
  `afplay`) as a single optional smoke test (Req 3.3) — not run in CI by default.
- Persistence smoke test: real JSON-file store survives a simulated process restart.

### Test seams

All side effects (`Clock`, `TerminalRenderer`, `Notifier`, `SoundPlayer`, `LogStore`,
`ConfigStore`, `ControlChannel`) are injected interfaces, so the `SessionRunner` loop and the
domain core run fully in-memory under test with deterministic fakes.
