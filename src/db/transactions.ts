import type { DatabaseSync } from "node:sqlite";

export function writeTransaction<Result>(
  database: DatabaseSync,
  write: () => Result,
): Result {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}
