import {
  existsSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute } from "node:path";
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
  let db;
  let fd;
  let ownsOutput = false;
  try {
    fd = openSync(output, "wx");
    ownsOutput = true;
    db = openDatabase(path, "hybrid");
    db.exec("BEGIN IMMEDIATE");
    const mappings = JSON.parse(
      readFileSync(
        new URL("../config/plan-backed-staffing.json", import.meta.url),
        "utf8",
      ),
    );
    const result = populatePlanBackedWorkspace(
      db,
      { id: "fixture-admin", role: "admin", managedTeamIds: [] },
      mappings,
      { sourceMode: "hybrid", consent: true, now: new Date().toISOString() },
    );
    writeFileSync(fd, JSON.stringify(result, null, 2));
    closeSync(fd);
    fd = undefined;
    db.exec("COMMIT");
    console.log(
      JSON.stringify({
        status: "prepared",
        povs: result.assignments.length,
        planBacked: result.assignments.filter((r) => r.planIds.length).length,
        contributors: result.assignments.filter((r) => r.contributorId).length,
      }),
    );
  } catch (error) {
    if (db?.isTransaction) db.exec("ROLLBACK");
    if (fd !== undefined) {
      closeSync(fd);
      fd = undefined;
    }
    if (ownsOutput && existsSync(output)) unlinkSync(output);
    console.error(
      error instanceof Error ? error.message : "Local cohort failed",
    );
    process.exitCode = 1;
  } finally {
    db?.close();
  }
}
