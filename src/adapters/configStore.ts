/**
 * ConfigStore — durable, file-backed persistence for the `pomo` configuration.
 *
 * Reads and writes the versioned `config.json` format described in the design
 * document:
 *
 * ```json
 * { "version": 1, "workMs": ..., "shortBreakMs": ..., "longBreakMs": ..., "cycleLength": ... }
 * ```
 *
 * When the file is absent, {@link FileConfigStore.read} returns the documented
 * {@link DEFAULTS} rather than failing, so a fresh install behaves as though the
 * defaults had been written. Writes are atomic (temp-file + rename) so a crash
 * mid-write cannot corrupt the persisted configuration.
 */

import { rename, writeFile, readFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { ConfigStore } from "./interfaces.js";
import type { Config } from "../types.js";
import { DEFAULTS } from "../domain/config.js";

/** Current on-disk schema version for the persisted config file. */
const CONFIG_VERSION = 1;

/** The persisted shape of the config file: the config plus a schema version. */
interface PersistedConfig extends Config {
  version: number;
}

/**
 * File-backed {@link ConfigStore}.
 *
 * The target path is supplied via the constructor so tests can point it at a
 * temporary location and so the CLI can resolve an OS-appropriate app-data
 * directory at startup.
 */
export class FileConfigStore implements ConfigStore {
  /**
   * @param filePath Absolute path to the `config.json` file.
   */
  constructor(private readonly filePath: string) {}

  /**
   * Reads the persisted configuration.
   *
   * Returns {@link DEFAULTS} when the file does not exist. Any other read or
   * parse failure is propagated so callers can fail safe rather than silently
   * overwrite a corrupt file.
   */
  async read(): Promise<Config> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (isNotFound(error)) {
        return { ...DEFAULTS };
      }
      throw error;
    }

    const parsed = JSON.parse(raw) as Partial<PersistedConfig>;
    return {
      workMs: parsed.workMs ?? DEFAULTS.workMs,
      shortBreakMs: parsed.shortBreakMs ?? DEFAULTS.shortBreakMs,
      longBreakMs: parsed.longBreakMs ?? DEFAULTS.longBreakMs,
      cycleLength: parsed.cycleLength ?? DEFAULTS.cycleLength,
    };
  }

  /**
   * Writes the configuration durably using a temp-file + atomic rename so a
   * crash mid-write cannot leave a partially written file in place.
   */
  async write(config: Config): Promise<void> {
    const payload: PersistedConfig = {
      version: CONFIG_VERSION,
      workMs: config.workMs,
      shortBreakMs: config.shortBreakMs,
      longBreakMs: config.longBreakMs,
      cycleLength: config.cycleLength,
    };

    await mkdir(dirname(this.filePath), { recursive: true });

    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await rename(tempPath, this.filePath);
  }
}

/** Returns `true` when `error` is a Node "file not found" (`ENOENT`) error. */
function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
