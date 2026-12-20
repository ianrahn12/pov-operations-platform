import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { openDatabase } from "../src/db/database.ts";
import { populatePlanBackedWorkspace } from "../src/application/plan-backed-population.ts";

const [confirmation, output] = process.argv.slice(2);
const path = process.env.DB_PATH;
if (
  confirmation !== "--confirm-local" ||
  !path ||
  !isAbsolute(path) ||
  !existsSync(path) ||
  process.env.SOURCE_MODE !== "hybrid" ||
  process.env.HOSTED_DEMO === "true" ||
  process.env.RAILWAY_ENVIRONMENT_ID ||
  !output ||
  !isAbsolute(output) ||
  existsSync(output)
) {
  console.error(
    "Use explicit local Hybrid DB_PATH and --confirm-local <new absolute outcome.json>; hosted execution and existing output are refused.",
  );
  process.exitCode = 1;
} else {
  const db = openDatabase(path, "hybrid");
  try {
    const mappings = JSON.parse(
      readFileSync(
        new URL("../config/hybrid-staffing.json", import.meta.url),
        "utf8",
      ),
    );
    const result = populatePlanBackedWorkspace(
      db,
      { id: "fixture-admin", role: "admin", managedTeamIds: [] },
      mappings,
      { sourceMode: "hybrid", consent: true, now: new Date().toISOString() },
    );
    writeFileSync(resolve(output), JSON.stringify(result, null, 2));
    console.log(
      JSON.stringify({
        status: "prepared",
        povs: result.assignments.length,
        planBacked: result.assignments.filter((r) => r.planIds.length).length,
        contributors: result.assignments.filter((r) => r.contributorId).length,
      }),
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Local cohort failed",
    );
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
