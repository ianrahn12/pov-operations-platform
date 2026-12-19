import type { DatabaseSync } from "node:sqlite";
import { migration001 } from "./migrations/001-foundation.ts";

const migrations = [migration001];

export function migrateDatabase(database: DatabaseSync): void {
  if (!database.isTransaction) {
    throw new Error("Database migrations require an active transaction.");
  }

  const version = database.prepare("PRAGMA user_version").get()?.user_version;
  if (
    typeof version !== "number" ||
    version < 0 ||
    version > migrations.length
  ) {
    throw new Error("Database schema version is not supported by this build.");
  }

  for (let index = version; index < migrations.length; index++) {
    database.exec(migrations[index]);
    database.exec(`PRAGMA user_version = ${index + 1};`);
  }
}
