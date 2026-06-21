# Requirements Document

## Introduction

The Pomodoro Activity Logger is a command-line tool that helps a user run the Pomodoro
technique while automatically keeping a record of completed work blocks. The tool, invoked
as `pomo`, runs focused work blocks with a live terminal countdown, fires cross-platform
desktop notifications when a block ends, automatically logs each completed work block, and
schedules short and long breaks across a configurable cycle. Users can pause, resume, and
cancel an active session, and review what they accomplished today.

For v1 (the Day-1 compromise), the tool fires desktop notifications and prints a live
countdown in the terminal. Live UI polish and idle detection are explicitly out of scope.

### Target Stack (recommended)

- Node + TypeScript
- `commander` for command parsing
- `node-notifier` for cross-platform desktop notifications
- `better-sqlite3` or a flat JSON file for the Log Store
- macOS sound via `afplay` or the notification's built-in sound

## Glossary

- **Work block**: A focused work interval of a configured duration (default 25 minutes).
- **Short break**: A rest interval between work blocks (default 5 minutes).
- **Long break**: A longer rest interval (default 15 minutes) taken after every N work blocks.
- **Cycle**: A sequence of work blocks and short breaks ending in a long break.
- **Cycle length (N)**: The number of work blocks between long breaks (default 4).
- **Session**: A continuous run of the cycle loop, started by `pomo start`.
- **Log Store**: The persistent record of completed work blocks.

## Requirements

### Requirement 1: Starting work blocks

**User Story:** As a user, I want to start a focused work block from the command line, so that I can begin a timed Pomodoro session immediately.

#### Acceptance Criteria

1. WHEN a user runs `pomo start` THEN the system SHALL begin a work block using the configured work-block duration
2. WHEN a user runs `pomo start` with an optional task label THEN the system SHALL associate that label with the work block and any resulting log entry
3. WHEN a user runs `pomo start` while a session is already active THEN the system SHALL refuse to start a second session and report that a session is already running
4. WHEN a work block begins THEN the system SHALL record the block's start time and configured duration

### Requirement 2: Countdown timer

**User Story:** As a user, I want to see a live countdown while a work block runs, so that I know how much focus time remains.

#### Acceptance Criteria

1. WHEN a work block is running THEN the system SHALL display the remaining time in the terminal, updating at least once per second
2. WHEN the remaining time is rendered THEN the system SHALL format it as minutes and seconds (MM:SS)
3. WHEN the remaining time reaches zero THEN the system SHALL stop the countdown and treat the work block as complete
4. WHEN a work block is paused THEN the system SHALL hold the displayed remaining time constant until the block is resumed

### Requirement 3: Completion notifications

**User Story:** As a user, I want a desktop notification and sound when a block ends, so that I can step away from the terminal during focus time.

#### Acceptance Criteria

1. WHEN a work block completes THEN the system SHALL fire a desktop notification indicating the work block has ended
2. WHEN a break completes THEN the system SHALL fire a desktop notification indicating the break has ended
3. WHEN a completion notification is fired THEN the system SHALL play an audible sound
4. WHEN a notification includes a task label THEN the system SHALL include that label in the notification text

### Requirement 4: Auto-logging completed blocks

**User Story:** As a user, I want completed work blocks recorded automatically, so that I have an accurate activity history without manual effort.

#### Acceptance Criteria

1. WHEN a work block completes THEN the system SHALL append a log entry to the Log Store
2. WHEN a log entry is created THEN the system SHALL record the start time, end time, duration, and task label (if any)
3. WHEN a work block is cancelled before completion THEN the system SHALL NOT create a log entry for that block
4. WHEN a break completes THEN the system SHALL NOT create a work-block log entry for the break
5. WHEN a log entry is written THEN the system SHALL persist it durably so it survives process restarts

### Requirement 5: Configurable durations and cycle count

**User Story:** As a user, I want to configure block durations and cycle length, so that the tool matches my preferred work rhythm.

#### Acceptance Criteria

1. WHEN a user sets the work-block duration THEN the system SHALL persist the value and use it for subsequent work blocks
2. WHEN a user sets the short-break or long-break duration THEN the system SHALL persist the value and use it for subsequent breaks
3. WHEN a user sets the cycle length N THEN the system SHALL persist the value and schedule a long break after every N work blocks
4. WHEN no configuration value has been set THEN the system SHALL use documented defaults (work 25m, short break 5m, long break 15m, cycle length 4)
5. WHEN a user provides an invalid configuration value (non-positive duration or non-positive cycle length) THEN the system SHALL reject it and leave the existing configuration unchanged

### Requirement 6: Break scheduling and the cycle loop

**User Story:** As a user, I want breaks scheduled automatically across a cycle, so that I rest at the right intervals without managing timers myself.

#### Acceptance Criteria

1. WHEN a work block completes and fewer than N work blocks have completed in the current cycle THEN the system SHALL schedule a short break
2. WHEN the Nth work block in a cycle completes THEN the system SHALL schedule a long break and reset the cycle's completed-block count
3. WHEN a break completes THEN the system SHALL begin the next work block, continuing the loop
4. WHEN the session loop runs THEN the system SHALL alternate work blocks and breaks in the order: work, break, work, break, with a long break replacing the short break every N work blocks
5. WHEN a user declines to continue at a break boundary THEN the system SHALL end the session cleanly

### Requirement 7: Pause, resume, and cancel

**User Story:** As a user, I want to pause, resume, or cancel the active session, so that I can handle interruptions without losing my place.

#### Acceptance Criteria

1. WHEN a user runs `pomo pause` during an active block THEN the system SHALL suspend the countdown and stop time from elapsing
2. WHEN a user runs `pomo resume` while paused THEN the system SHALL continue the countdown from the remaining time at the moment of pausing
3. WHEN a user runs `pomo cancel` THEN the system SHALL stop the active session without logging the in-progress work block
4. WHEN a user runs `pomo pause` or `pomo resume` while no session is active THEN the system SHALL report that there is no active session and make no state change
5. WHEN a session is paused and then resumed THEN the total elapsed work time SHALL exclude the paused interval

### Requirement 8: Reviewing today's log

**User Story:** As a user, I want to review the work blocks I completed today, so that I can see what I accomplished.

#### Acceptance Criteria

1. WHEN a user runs `pomo log` THEN the system SHALL display all work-block entries recorded for the current day
2. WHEN today's log is displayed THEN the system SHALL show each entry's start time, duration, and task label (if any)
3. WHEN today's log is displayed THEN the system SHALL show a total count of completed work blocks and total focused time for the day
4. WHEN no work blocks have been completed today THEN the system SHALL display a clear empty-state message
5. WHEN the log is filtered to the current day THEN the system SHALL exclude entries from other days
