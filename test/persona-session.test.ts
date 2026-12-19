import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import type { Actor } from "../src/authorization/policy.ts";
import type { PersonaSummary } from "../src/contracts/session.ts";
import { createPersonaSessions } from "../src/web/persona-session.ts";

test("the persona cookie selects only a server-owned fictional actor", async (t) => {
  const entry = (id: string, role: Actor["role"]) => ({
    summary: { id, label: `Fixture ${id}`, role } satisfies PersonaSummary,
    actor: { id, role, managedTeamIds: [] } satisfies Actor,
  });
  const directory = new Map([
    ["fixture-se", entry("fixture-se", "se")],
    ["fixture-admin", entry("fixture-admin", "admin")],
  ]);
  let workspaceAllowed = true;
  let timestamp = Date.UTC(2026, 4, 1);
  const sessions = createPersonaSessions(
    {
      list: () => [...directory.values()].map(({ summary }) => summary),
      find: (id) => directory.get(id),
    },
    {
      workspaceAllowed: () => workspaceAllowed,
      now: () => timestamp,
      secureCookies: true,
    },
  );
  const app = express();
  app.use("/api", sessions.router);
  app.get("/api/actor-test", (request, response) => {
    const actor = sessions.actor(request);
    response.status(actor ? 200 : 401).json({ id: actor?.id ?? null });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const get = (path: string, cookie?: string) =>
    fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
  const choose = (value: object, cookie?: string) =>
    fetch(`${base}/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(value),
    });

  const list = await get("/personas");
  assert.deepEqual(
    (await list.json()).personas.map((p: PersonaSummary) => p.id),
    ["fixture-se", "fixture-admin"],
  );
  const empty = await get("/session");
  assert.equal((await empty.json()).persona, null);
  assert.equal((await get("/actor-test")).status, 401);
  assert.equal((await choose({ personaId: "unknown" })).status, 400);

  const selected = await choose({ personaId: "fixture-se", role: "admin" });
  const attributes = selected.headers.get("set-cookie") ?? "";
  const cookie = attributes.split(";")[0];
  assert.match(attributes, /HttpOnly/);
  assert.match(attributes, /Secure/);
  assert.match(attributes, /SameSite=Strict/);
  const view = await selected.json();
  assert.equal(view.persona.role, "se");
  assert.equal(view.capabilities.administration, false);
  assert.deepEqual(await (await get("/actor-test", cookie)).json(), {
    id: "fixture-se",
  });

  const switched = await choose({ personaId: "fixture-admin" }, cookie);
  const adminCookie = (switched.headers.get("set-cookie") ?? "").split(";")[0];
  assert.equal((await switched.json()).capabilities.administration, true);
  assert.equal((await get("/actor-test", cookie)).status, 401);
  assert.equal((await get("/actor-test", adminCookie)).status, 200);
  workspaceAllowed = false;
  assert.equal((await get("/personas")).status, 401);
  assert.equal((await get("/actor-test", adminCookie)).status, 401);
  assert.equal((await choose({ personaId: "fixture-se" })).status, 401);
  workspaceAllowed = true;
  timestamp += 8 * 60 * 60 * 1000;
  assert.equal((await get("/actor-test", adminCookie)).status, 401);

  const next = await choose({ personaId: "fixture-se" });
  const nextCookie = (next.headers.get("set-cookie") ?? "").split(";")[0];
  directory.delete("fixture-se");
  assert.equal((await get("/actor-test", nextCookie)).status, 401);

  const malformed = await fetch(`${base}/session`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/html" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: "invalid_json" });
});
