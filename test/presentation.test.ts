import assert from "node:assert/strict";
import test from "node:test";
import { currency, date, number, percent } from "../client/src/format.ts";
import {
  entryDestination,
  roleLandingPath,
} from "../client/src/role-landing.ts";
import type { PersonaRole } from "../src/contracts/session.ts";

test("each role enters its workspace from root without intercepting deep links", () => {
  for (const [role, expected] of Object.entries({
    executive: "/reporting",
    manager: "/team-workspace",
    se: "/my-workspace",
    admin: "/integrations",
  })) {
    assert.equal(roleLandingPath(role as PersonaRole), expected);
    assert.equal(entryDestination("/", "", role as PersonaRole), expected);
    assert.equal(entryDestination("", "", role as PersonaRole), expected);
    assert.equal(entryDestination("", "?", role as PersonaRole), expected);
    for (const path of [
      "/povs/opaque%3Aid",
      "/povs",
      "/reporting",
      "/my-workspace",
      "/team-workspace",
      "/integrations",
      "/settings",
      "/notifications",
    ]) {
      assert.equal(entryDestination(path, "", role as PersonaRole), null);
    }
  }
});

test("filtered root links keep their query instead of taking the role default", () => {
  for (const role of ["executive", "manager", "se", "admin"] as const) {
    for (const search of [
      "?health=at_risk",
      "?lifecycle=active&type=traditional",
      "?q=Lantern",
    ]) {
      assert.equal(entryDestination("/", search, role), null);
      assert.equal(entryDestination("", search, role), null);
    }
  }
});

test("shared display formats keep exact cents, zeroes, unknowns and UTC dates distinct", () => {
  assert.equal(currency(20_000_000, true), "$200K");
  assert.equal(currency(20_000_001), "$200,000.01");
  assert.equal(currency(0), "$0.00");
  assert.equal(currency(null), "Unknown");
  assert.equal(number.format(1234.5), "1,234.5");
  assert.equal(percent.format(1 / 3), "33.3%");
  assert.equal(percent.format(0), "0%");
  assert.equal(date("2026-06-01"), "Jun 1, 2026");
  assert.equal(date("2026-06-01T00:01:00.000Z"), "Jun 1, 2026");
  assert.equal(date(null), "Not set");
  assert.equal(date("not-a-date", "Unknown"), "Unknown");
});
