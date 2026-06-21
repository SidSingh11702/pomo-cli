/**
 * JSON-backed implementation of the {@link LogStore} interface.
 *
 * Entries are persisted to a single versioned `log.json` file of the form
 * `{ "version": 1, "entries": [...] }` (see the Data Models section of the
 * design document). Writes are atomic — the full file is serialized to a
 * sibling temp file which is then renamed over the target, so a crash
 * mid-write can never leave a partially written `log.json` behind.
 *
 * Reads fail safe: a missing file yields an empty list, while a corrupt or
 * unreadable file surfaces a clear error rather than silently discarding data,
 * ensuring the caller never overwrites existing data with partial state.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";

import type { LogStore } from "./interfaces.js";
import type { LogEntry } from "../types.js";

/** Current on-disk schema version for the persisted log file. */
export const LOG_FILE_VERSION = 1;

/** Shape of the persisted `log.json` document. */
interface LogFile {
  version: number;
  entries: LogEntry[];
}

/**
 * Creates a JSON-file-backed {@link LogStore} rooted at `filePath`.
 *
 * The path is injected so the store can be pointed at a temp directory in
 * tests. The containing directory is created on demand when the first entry is
 * appended.
 */
export class JsonLogStore implements LogStore {
  constructor(private readonly filePath: string) {}

  /**
   * Appends a single entry to the store atomically.
   *
   * The existing entries are read, the new entry is appended, and the whole
   * document is written to a temp file before being renamed over the target.
   * If the existing file is corrupt, the append is aborted (the error from
   * {@link readAll} propagates) so partial data is never overwritten.
   */
  async append(entry: LogEntry): Promise<void> {
    const entries = await this.readAll();
    entries.push(entry);
    await this.writeAtomic({ version: LOG_FILE_VERSION, entries });
  }

  /**
   * Reads all persisted entries.
   *
   * Returns an empty list when the file does not yet exist. Throws a clear
   * error when the file exists but cannot be read or parsed, so callers never
   * mistake a corrupt file for an empty store.
   */
  async readAll(): Promise<LogEntry[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (err) {
      if (isNotFound(err)) {
        return [];
      }
      throw new Error(
        `Failed to read log file at ${this.filePath}: ${describeError(err)}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Log file at ${this.filePath} is corrupt and could not be parsed: ${describeError(err)}`,
      );
    }

    if (!isLogFile(parsed)) {
      throw new Error(
        `Log file at ${this.filePath} is corrupt: expected { version, entries[] }.`,
      );
    }

    return parsed.entries;
  }

  /**
   * Serializes `data` and writes it to disk atomically: write to a unique
   * temp file in the same directory, then rename over the target. The rename
   * is atomic on POSIX filesystems, so readers see either the old or the new
   * file, never a partial write.
   */
  private async writeAtomic(data: LogFile): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });

    const tmpPath = path.join(
      dir,
      `.${path.basename(this.filePath)}.${process.pid}.${Date.now()}.tmp`,
    );
    const serialized = `${JSON.stringify(data, null, 2)}\n`;

    try {
      await fs.writeFile(tmpPath, serialized, "utf8");
      await fs.rename(tmpPath, this.filePath);
    } catch (err) {
      // Best-effort cleanup of the temp file; never mask the original error.
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw new Error(
        `Failed to write log file at ${this.filePath}: ${describeError(err)}`,
      );
    }
  }
}

/** Type guard for a well-formed persisted log document. */
function isLogFile(value: unknown): value is LogFile {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.version === "number" && Array.isArray(candidate.entries)
  );
}

/** Returns true when an error represents a missing file (ENOENT). */
function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as NodeJS.ErrnoException).code === "ENOENT"
  );
}

/** Extracts a human-readable message from an unknown thrown value. */
function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
