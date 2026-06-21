# pomo — Pomodoro Activity Logger

A command-line Pomodoro timer that automatically logs your completed work blocks. Run focused
work blocks with a live terminal countdown, get desktop notifications with sound at each
boundary, and review what you accomplished today.

## Features

- Live terminal countdown (1 Hz refresh), formatted as `MM:SS`
- Cross-platform desktop notifications with sound at work/break boundaries
- Automatic, durable logging of every completed work block
- Configurable work/break durations and cycle length, with sensible defaults
- Pause, resume, and cancel an active session from a second terminal
- Review today's completed blocks with totals

## Requirements

- Node.js >= 18

## Install

```bash
npm install
npm run build
```

This produces the `pomo` entrypoint at `dist/pomo.js`. You can run it directly with
`node dist/pomo.js <command>`, or link it globally with `npm link` to use `pomo` on your PATH.

## Usage

```bash
pomo start [task]        # start a session (optional task label)
pomo pause               # pause the active session
pomo resume              # resume a paused session
pomo cancel              # cancel without logging the in-progress block
pomo log                 # show today's completed work blocks
pomo config [options]    # view or update settings
```

### Configuration

```bash
pomo config --work 25 --short-break 5 --long-break 15 --cycle 4
```

| Option           | Meaning                                | Default |
| ---------------- | -------------------------------------- | ------- |
| `--work`         | Work-block duration (minutes)          | 25      |
| `--short-break`  | Short-break duration (minutes)         | 5       |
| `--long-break`   | Long-break duration (minutes)          | 15      |
| `--cycle`        | Work blocks between long breaks (N)     | 4       |

Settings persist under your OS app-data directory (e.g. `~/.config/pomo/` on Linux/macOS),
alongside the activity log.

## Development

```bash
npm test          # run the full test suite once
npm run test:watch
npm run build     # type-check and compile
```

The codebase separates a pure domain core (timer math, cycle scheduling, configuration,
formatting, log queries) from side-effecting adapters (terminal, notifier, sound, persistence,
control channel) behind interfaces. Correctness properties are covered by
[fast-check](https://github.com/dubzzz/fast-check) property-based tests, with example and
integration tests for guards and side effects.

## Architecture

- `src/domain/` — pure logic, no I/O
- `src/adapters/` — side effects behind interfaces (clock, renderer, notifier, sound, stores, IPC)
- `src/session/` — the `SessionRunner` cycle loop
- `src/cli.ts` — the `commander`-based command surface

## License

[MIT](LICENSE) © Siddharth Singh
