import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SourceMode } from "../config.ts";
import { migrateDatabase } from "./migrations.ts";

export class DatabaseModeError extends Error {}

export function openDatabase(
  path: string,
  mode: SourceMode = "offline",
): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);

  try {
    database.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON;
      PRAGMA recursive_triggers = ON;
      BEGIN IMMEDIATE;
    `);
    const hasMetadata =
      database
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'app_metadata'",
        )
        .get() !== undefined;
    database.exec(`
      CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
    `);
    const savedMode = database
      .prepare("SELECT value FROM app_metadata WHERE key = ?")
      .get("source_mode");
    const existingMode = savedMode?.value ?? (hasMetadata ? "offline" : mode);
    if (existingMode !== mode) {
      throw new DatabaseModeError(
        "DB_PATH points to a database for a different SOURCE_MODE. Use a separate file.",
      );
    }
    const insert = database.prepare(
      "INSERT OR IGNORE INTO app_metadata (key, value) VALUES (?, ?)",
    );
    insert.run("source_mode", mode);
    insert.run("initialized_at", new Date().toISOString());
    migrateDatabase(database);
    database.exec("COMMIT; PRAGMA journal_mode = WAL;");
    return database;
  } catch (error) {
    try {
      if (database.isTransaction) database.exec("ROLLBACK;");
    } finally {
      database.close();
    }
    throw error;
  }
}

export function readDatabaseInitializedAt(
  database: DatabaseSync,
): string | undefined {
  try {
    const row = database
      .prepare("SELECT value FROM app_metadata WHERE key = ?")
      .get("initialized_at");
    return typeof row?.value === "string" ? row.value : undefined;
  } catch {
    return undefined;
  }
}

export function isDatabaseReady(database: DatabaseSync): boolean {
  return readDatabaseInitializedAt(database) !== undefined;
}
