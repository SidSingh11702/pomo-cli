/**
 * Integration test for {@link JsonLogStore} persistence across a simulated
 * process restart (Task 9.4, Requirement 4.5).
 *
 * Unlike the property test in `logStore.test.ts`, this is an example-based
 * integration test exercising the real JSON file on disk: entries are appended
 * through one store instance, then a *fresh* store instance is constructed over
 * the same path — simulating a new process starting up — and `readAll()` must
 * return the previously written entries, in order, with every field intact.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { JsonLogStore } from "./logStore.js";
import type { LogEntry } from "../types.js";

describe("JsonLogStore — persistence across restart", () => {
  let dir: string;
  let filePath: string;

  beforeEach(async () => {
    // Unique temp directory per test run so concurrent/repeated runs never clash.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "pomo-logstore-int-"));
    filePath = path.join(dir, "log.json");
  });

  afterEach(async () => {
    // Clean up the temp directory and everything in it.
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("reads back appended entries in order from a fresh store instance", async () => {
    const entries: LogEntry[] = [
      {
        id: "11111111-1111-1111-1111-111111111111",
        taskLabel: "write design doc",
        startedAtMs: 1_716_200_000_000,
        endedAtMs: 1_716_201_500_000,
        durationMs: 1_500_000,
        kind: "work",
      },
      {
        id: "22222222-2222-2222-2222-222222222222",
        taskLabel: null,
        startedAtMs: 1_716_210_000_000,
        endedAtMs: 1_716_211_500_000,
        durationMs: 1_500_000,
        kind: "work",
      },
      {
        id: "33333333-3333-3333-3333-333333333333",
        taskLabel: "review PR",
        startedAtMs: 1_716_220_000_000,
        endedAtMs: 1_716_221_200_000,
        durationMs: 1_200_000,
        kind: "work",
      },
    ];

    // Phase 1: append every entry through the original store instance.
    const writer = new JsonLogStore(filePath);
    for (const entry of entries) {
      await writer.append(entry);
    }

    // Phase 2: simulate a process restart — construct a brand-new store over
    // the same path with no shared in-memory state — and read everything back.
    const reader = new JsonLogStore(filePath);
    const readBack = await reader.readAll();

    // Entries survive in order with every field intact.
    expect(readBack).toEqual(entries);
  });

  it("persists a single entry with all fields intact across a restart", async () => {
    const entry: LogEntry = {
      id: "44444444-4444-4444-4444-444444444444",
      taskLabel: "focus block",
      startedAtMs: 1_716_300_000_000,
      endedAtMs: 1_716_301_500_000,
      durationMs: 1_500_000,
      kind: "work",
    };

    await new JsonLogStore(filePath).append(entry);

    // A fresh instance must observe the durable on-disk entry.
    const reloaded = await new JsonLogStore(filePath).readAll();

    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toEqual(entry);
  });

  it("a fresh store sees entries appended by another instance interleaved with its own", async () => {
    const first: LogEntry = {
      id: "55555555-5555-5555-5555-555555555555",
      taskLabel: "morning block",
      startedAtMs: 1_716_400_000_000,
      endedAtMs: 1_716_401_500_000,
      durationMs: 1_500_000,
      kind: "work",
    };
    const second: LogEntry = {
      id: "66666666-6666-6666-6666-666666666666",
      taskLabel: null,
      startedAtMs: 1_716_410_000_000,
      endedAtMs: 1_716_411_500_000,
      durationMs: 1_500_000,
      kind: "work",
    };

    // Original process appends the first entry.
    await new JsonLogStore(filePath).append(first);

    // A "restarted" process appends a second entry; it must preserve the first.
    await new JsonLogStore(filePath).append(second);

    // Yet another fresh instance reads the full, ordered history.
    const readBack = await new JsonLogStore(filePath).readAll();
    expect(readBack).toEqual([first, second]);
  });
});
