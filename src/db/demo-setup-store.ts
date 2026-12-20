import type { DatabaseSync } from "node:sqlite";
import { registryStore } from "./registry-store.ts";
import { writeTransaction } from "./transactions.ts";

const markerKey = "compact_demo_setup";

export type DemoSetupMarker = {
  version: string;
  preparedOn: string;
  snapshot: string;
};

export function demoSetupStore(database: DatabaseSync) {
  return {
    mode() {
      return {
        source: database
          .prepare("SELECT value FROM app_metadata WHERE key = 'source_mode'")
          .get()?.value,
        workspace: database
          .prepare("SELECT source_mode FROM workspace_state WHERE id = 1")
          .get()?.source_mode,
        schema: database.prepare("PRAGMA user_version").get()?.user_version,
      };
    },
    marker(): unknown {
      const value = database
        .prepare("SELECT value FROM app_metadata WHERE key = ?")
        .get(markerKey)?.value;
      if (typeof value !== "string") return null;
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    },
    snapshot(): string {
      // Sync attempts and notification reads may change without changing the underlying workspace.
      const ignored = new Set([
        "app_metadata",
        "sync_runs",
        "source_sync_state",
        "notifications",
        "risk_rules",
      ]);
      const tables = database
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
        .map((row) => String(row.name))
        .filter((name) => !ignored.has(name));
      const rows = tables.map((name) => [
        name,
        database
          .prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`)
          .all()
          .map((row) => JSON.stringify(row))
          .sort(),
      ]);
      const rules = registryStore(database).riskRules();
      const unknownRules = database
        .prepare("SELECT id FROM risk_rules")
        .all()
        .map((row) => String(row.id))
        .filter((id) => !rules.some((rule) => rule.id === id))
        .sort();
      return JSON.stringify({ rows, rules, unknownRules });
    },
    save(marker: DemoSetupMarker) {
      writeTransaction(database, () => {
        database
          .prepare(
            "INSERT INTO app_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          )
          .run(markerKey, JSON.stringify(marker));
      });
    },
  };
}
