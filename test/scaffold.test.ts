import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openDatabase } from "../src/db/database.ts";
import { createApp } from "../src/web/app.ts";

test("opens the same SQLite database without resetting saved values", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pov-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "nested", "pov.sqlite");
  const first = openDatabase(path);
  const recordedAt = "2026-01-01T00:00:00.000Z";

  try {
    const saved = first
      .prepare("UPDATE app_metadata SET value = ? WHERE key = ?")
      .run(recordedAt, "initialized_at");
    assert.equal(saved.changes, 1);
    first
      .prepare("INSERT INTO app_metadata (key, value) VALUES (?, ?)")
      .run("test_marker", "preserved");
  } finally {
    first.close();
  }

  const reopened = openDatabase(path);
  try {
    const read = reopened.prepare(
      "SELECT value FROM app_metadata WHERE key = ?",
    );
    assert.equal(read.get("initialized_at")?.value, recordedAt);
    assert.equal(read.get("test_marker")?.value, "preserved");
  } finally {
    reopened.close();
  }
});

const shell =
  '<!doctype html><title>Scaffold fixture</title><div id="root"></div>';

async function serveScaffold(t: TestContext, commit?: string) {
  const dir = mkdtempSync(join(tmpdir(), "pov-http-"));
  const client = join(dir, "client");
  mkdirSync(join(client, "assets"), { recursive: true });
  writeFileSync(join(client, "index.html"), shell);
  writeFileSync(join(client, "assets", "app.css"), "body { margin: 0; }");

  const database = openDatabase(join(dir, "pov.sqlite"));
  const server = createApp(
    database,
    client,
    undefined,
    undefined,
    commit,
  ).listen(0, "127.0.0.1");
  t.after(async () => {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { database, client, baseUrl: `http://127.0.0.1:${address.port}` };
}

test("serves the client shell and assets without masking API or asset misses", async (t) => {
  const { baseUrl, client } = await serveScaffold(t);
  const options = { headers: { Accept: "text/html" } };
  for (const path of ["/", "/status"]) {
    const page = await fetch(`${baseUrl}${path}`, options);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
    assert.equal(await page.text(), shell);
  }

  const stylesheet = await fetch(`${baseUrl}/assets/app.css`);
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get("content-type") ?? "", /^text\/css/);
  assert.equal(await stylesheet.text(), "body { margin: 0; }");

  const missingApi = await fetch(`${baseUrl}/api/unknown`, options);
  assert.equal(missingApi.status, 404);
  assert.match(
    missingApi.headers.get("content-type") ?? "",
    /^application\/json/,
  );
  assert.deepEqual(await missingApi.json(), { error: "not_found" });

  for (const path of ["/assets/missing.js", "/not-a-page"]) {
    const missing = await fetch(`${baseUrl}${path}`, options);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), "Not found");
  }

  rmSync(join(client, "index.html"));
  const unbuilt = await fetch(`${baseUrl}/status`, options);
  assert.equal(unbuilt.status, 503);
  assert.equal(
    await unbuilt.text(),
    "Client build unavailable. Run npm run build.",
  );

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
});

test("health reports the configured deployed commit whether or not the database is ready", async (t) => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const { database, baseUrl } = await serveScaffold(t, commit);
  const healthy = await fetch(`${baseUrl}/healthz`);
  assert.equal(healthy.status, 200);
  assert.deepEqual(await healthy.json(), { status: "ok", commit });

  database
    .prepare("DELETE FROM app_metadata WHERE key = ?")
    .run("initialized_at");
  const unhealthy = await fetch(`${baseUrl}/healthz`);
  assert.equal(unhealthy.status, 503);
  assert.deepEqual(await unhealthy.json(), { status: "unavailable", commit });
});

test("reports persisted bootstrap metadata and database readiness over HTTP", async (t) => {
  const { database, baseUrl } = await serveScaffold(t);
  const initializedAt = "2026-01-01T00:00:00.000Z";
  database
    .prepare("UPDATE app_metadata SET value = ? WHERE key = ?")
    .run(initializedAt, "initialized_at");

  const bootstrap = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.headers.get("cache-control"), "no-store");
  assert.deepEqual(await bootstrap.json(), { initializedAt });

  const healthy = await fetch(`${baseUrl}/healthz`);
  assert.equal(healthy.status, 200);
  assert.equal(healthy.headers.get("cache-control"), "no-store");
  assert.deepEqual(await healthy.json(), { status: "ok" });

  database
    .prepare("DELETE FROM app_metadata WHERE key = ?")
    .run("initialized_at");
  const unhealthy = await fetch(`${baseUrl}/healthz`);
  assert.equal(unhealthy.status, 503);
  assert.deepEqual(await unhealthy.json(), { status: "unavailable" });

  const unavailable = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "database_unavailable" });
});
