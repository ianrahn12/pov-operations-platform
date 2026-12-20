import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Actor,
  canChangeStaffing,
  canClosePov,
  canEditExecution,
  canReadCapturedAttribution,
  canResolvePovSource,
  canWriteEffort,
  isAdministrator,
  type PovAccessSubject,
  povReadAccess,
} from "../src/authorization/policy.ts";

const actor = (
  id: string,
  role: Actor["role"] = "se",
  managedTeamIds: string[] = [],
): Actor => ({ id, role, managedTeamIds });

const open: PovAccessSubject = {
  teamId: "team-a",
  primeSeId: "se-prime",
  contributorIds: ["se-sn", "se-collaborator"],
  closed: false,
  everAssigned: true,
};

test("participants have an evaluation view and may change only their own effort", () => {
  const collaborator = actor("se-collaborator");
  assert.equal(povReadAccess(collaborator, open), "participation");
  assert.equal(canWriteEffort(collaborator, open, collaborator.id), true);
  assert.equal(canWriteEffort(collaborator, open, "se-sn"), false);
  assert.equal(canEditExecution(collaborator, open), false);
  assert.equal(canChangeStaffing(collaborator, open, "team-a"), false);
  assert.equal(canClosePov(collaborator, open, "technical_win"), false);
  assert.equal(canResolvePovSource(collaborator, open), false);
  assert.equal(povReadAccess(actor("unrelated"), open), "none");
  const removed = { ...open, contributorIds: ["se-sn"] };
  assert.equal(povReadAccess(collaborator, removed), "none");
  assert.equal(canWriteEffort(collaborator, removed, collaborator.id), false);
  assert.equal(
    canReadCapturedAttribution(collaborator, {
      teamId: "team-a",
      seId: collaborator.id,
    }),
    true,
  );
});

test("only managers of the affected teams can transfer staffing", () => {
  const manager = actor("manager", "manager", ["team-a"]);
  const spanning = actor("spanning", "manager", ["team-a", "team-b"]);
  const executive = actor("executive", "executive");
  assert.equal(povReadAccess(manager, open), "full");
  assert.equal(canChangeStaffing(manager, open, "team-a"), true);
  assert.equal(canChangeStaffing(manager, open, "team-b"), false);
  assert.equal(canChangeStaffing(spanning, open, "team-b"), true);
  assert.equal(povReadAccess(executive, open), "full");
  assert.equal(canChangeStaffing(executive, open, "team-a"), false);
  assert.equal(isAdministrator(executive), false);
  assert.equal(isAdministrator(actor("admin", "admin")), true);
});

test("only the responsible manager can cancel before any prime assignment", () => {
  const manager = actor("manager", "manager", ["team-a"]);
  const unstaffed = { ...open, primeSeId: null, everAssigned: false };
  assert.equal(povReadAccess(manager, unstaffed), "full");
  assert.equal(canClosePov(manager, unstaffed, "cancelled"), true);
  assert.equal(canClosePov(manager, unstaffed, "inconclusive"), false);
  assert.equal(canClosePov(manager, open, "cancelled"), false);
  assert.equal(
    canClosePov(manager, { ...unstaffed, everAssigned: true }, "cancelled"),
    false,
  );
  assert.equal(
    canClosePov(manager, { ...unstaffed, teamId: null }, "cancelled"),
    false,
  );
  assert.equal(
    canClosePov(actor("other", "manager", ["team-b"]), unstaffed, "cancelled"),
    false,
  );
  assert.equal(canClosePov(actor("se-prime"), open, "technical_win"), true);
});

test("frozen team and SE attribution do not confer current POV access", () => {
  const current = { ...open, primeSeId: "se-replacement", teamId: "team-b" };
  const formerPrime = actor("se-prime");
  const formerManager = actor("manager", "manager", ["team-a"]);
  const frozen = { teamId: "team-a", seId: "se-prime" };
  for (const viewer of [formerPrime, formerManager]) {
    assert.equal(canReadCapturedAttribution(viewer, frozen), true);
    assert.equal(povReadAccess(viewer, current), "none");
    assert.equal(canEditExecution(viewer, current), false);
  }
});
