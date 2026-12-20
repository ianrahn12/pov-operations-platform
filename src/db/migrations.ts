import type { DatabaseSync } from "node:sqlite";
import { migration001 } from "./migrations/001-foundation.ts";
import { migration002 } from "./migrations/002-plan-workspaces.ts";
import { migration003 } from "./migrations/003-operational-teams.ts";

import { migration004 } from "./migrations/004-plan-content-replay.ts";

import { migration005 } from "./migrations/005-plan-application-history.ts";

const migrations = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
];
export const databaseSchemaVersion = migrations.length;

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
