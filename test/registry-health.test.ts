import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/db/database.ts";
import { initializeOfflineFixtures } from "../src/db/fixture-seed.ts";
import { registryStore } from "../src/db/registry-store.ts";
import {
  commercialFollowup,
  defaultRiskRules,
  evaluatePovHealth,
  type PovHealthInput,
} from "../src/domain/registry-health.ts";

const base: PovHealthInput = {
  lifecycle: "active",
  primeSeId: "fixture-se",
  createdAt: "2026-06-12T00:00:00.000Z",
  meaningfulUpdatedAt: "2026-06-12T00:00:00.000Z",
  targetCompletionOn: "2026-06-19",
  manualRiskReason: null,
  manualRiskAt: null,
  hasCriteria: true,
  sourceGap: null,
};
const keys = (result: ReturnType<typeof evaluatePovHealth>) =>
  result.execution.map(({ rule }) => rule.id);

test("health separates overdue, weekday boundaries, hygiene, manual escalation and commercial follow-up", () => {
  assert.equal(evaluatePovHealth(base, "2026-06-11").health, "on_track");
  assert.deepEqual(keys(evaluatePovHealth(base, "2026-06-12")), ["due_soon"]);
  assert.deepEqual(keys(evaluatePovHealth(base, "2026-06-19")), [
    "due_soon",
    "inactive",
  ]);
  assert.deepEqual(keys(evaluatePovHealth(base, "2026-06-20")), [
    "overdue",
    "inactive",
  ]);
  const onlyData = evaluatePovHealth(
    { ...base, targetCompletionOn: null, sourceGap: "Missing source" },
    "2026-06-12",
  );
  assert.equal(onlyData.health, "on_track");
  assert.deepEqual(
    onlyData.data.map(({ rule }) => rule.id),
    ["missing_source"],
  );
  const rules = defaultRiskRules.map((rule) =>
    rule.id === "manual_risk" ? { ...rule, enabled: false } : rule,
  );
  assert.equal(
    evaluatePovHealth(
      { ...base, lifecycle: "on_hold", manualRiskReason: "Sponsor concern" },
      "2026-06-12",
      rules,
    ).health,
    "at_risk",
  );
  assert.equal(
    evaluatePovHealth(
      {
        ...base,
        lifecycle: "closed",
        manualRiskReason: "Earlier sponsor concern",
      },
      "2026-06-20",
    ).health,
    "not_assessed",
  );
  assert.equal(
    commercialFollowup("2026-05-16", "2026-06-14", defaultRiskRules),
    undefined,
  );
  assert.equal(
    commercialFollowup("2026-05-16", "2026-06-15", defaultRiskRules)?.rule.id,
    "commercial_followup",
  );
});

test("a supplied source requirements reader is authoritative rather than combined with fixture heuristics", async (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  await initializeOfflineFixtures(db);
  db.exec(
    "UPDATE povs SET lifecycle = 'active' WHERE id = 'fixture-pov-lantern'",
  );
  const missing = ["plan", "moveworks"];
  const store = registryStore(db, {
    sourceRequirements: () => ({ missing, complete: false }),
  });
  assert.deepEqual(store.sourceStatus("fixture-pov-lantern")?.missing, missing);
  const state = store.healthInputs("fixture-pov-lantern");
  assert.ok(state);
  assert.equal(
    state.sourceGap,
    "Review missing source records: plan, moveworks.",
  );
  assert.equal(evaluatePovHealth(state, "2026-06-15").data.length, 1);
  const complete = registryStore(db, {
    sourceRequirements: () => ({ missing: [], complete: true }),
  });
  assert.equal(complete.healthInputs("fixture-pov-lantern")?.sourceGap, null);
});
