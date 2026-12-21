import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { ConfigurationError, loadServerConfig } from "../src/config.ts";
import { DatabaseModeError, openDatabase } from "../src/db/database.ts";

const verifiedBase = "https://marketplace.moveworks.com/api/purple-suite";
const dummyHybrid = {
  SOURCE_MODE: "hybrid",
  PURPLESUITE_INSTANCE_ID: "test-instance-id",
  PURPLESUITE_API_TOKEN: "dummy-token-not-a-credential",
};

function temporaryDirectory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pov-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("defaults to offline, ignores PurpleSuite values and preserves the scaffold DB path", (t) => {
  const absent = join(temporaryDirectory(t), "absent.env");
  const config = loadServerConfig(
    { PURPLESUITE_API_TOKEN: "not a bearer token" },
    absent,
  );
  assert.equal(config.sourceMode, "offline");
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 3000);
  assert.equal(basename(config.databasePath), "pov.sqlite");
  assert.equal("purpleSuite" in config, false);
});

test("keeps only a full lowercase Railway commit ID for the health check", (t) => {
  const absent = join(temporaryDirectory(t), "absent.env");
  const commit = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(
    loadServerConfig({ RAILWAY_GIT_COMMIT_SHA: commit }, absent).commit,
    commit,
  );
  for (const value of [
    "",
    "0123456",
    commit.toUpperCase(),
    `${commit}0`,
    `${commit}\n`,
  ])
    assert.equal(
      loadServerConfig({ RAILWAY_GIT_COMMIT_SHA: value }, absent).commit,
      undefined,
    );
});

test("loads a local dotenv file at runtime and gives injected server variables priority", (t) => {
  const local = join(temporaryDirectory(t), ".env");
  writeFileSync(
    local,
    [
      "SOURCE_MODE=hybrid",
      "PORT=3123",
      'DB_PATH=".data/demo hybrid.sqlite"',
      "PURPLESUITE_INSTANCE_ID=stub-local-instance",
      "PURPLESUITE_API_TOKEN=stub-local-token",
    ].join("\n"),
  );
  const config = loadServerConfig(
    {
      PORT: "4231",
      PURPLESUITE_API_TOKEN: "stub-injected-token",
      PURPLESUITE_API_BASE_URL: `${verifiedBase}/`,
    },
    local,
  );
  assert.equal(config.port, 4231);
  assert.equal(config.databasePath, ".data/demo hybrid.sqlite");
  assert.ok(config.sourceMode === "hybrid");
  assert.deepEqual(config.purpleSuite, {
    baseUrl: verifiedBase,
    instanceId: "stub-local-instance",
    apiToken: "stub-injected-token",
  });
});

test("test runtime skips the local file and cannot select hybrid mode", (t) => {
  const local = join(temporaryDirectory(t), ".env");
  writeFileSync(
    local,
    "SOURCE_MODE=hybrid\nPORT=broken\nDB_PATH=should-not-use.sqlite\n",
  );
  const config = loadServerConfig({ NODE_ENV: "test", ...dummyHybrid }, local);
  assert.equal(config.sourceMode, "offline");
  assert.equal(config.port, 3000);
  assert.equal(basename(config.databasePath), "pov.sqlite");
  assert.equal("purpleSuite" in config, false);
});

test("requires usable hybrid variables and validates active setting values without echoing them", (t) => {
  const absent = join(temporaryDirectory(t), "absent.env");
  for (const [input, message] of [
    [{ SOURCE_MODE: "invalid-mode" }, "SOURCE_MODE must be offline or hybrid."],
    [{ PORT: "65536" }, "PORT must be an integer from 0 to 65535."],
    [
      { ...dummyHybrid, PURPLESUITE_INSTANCE_ID: "" },
      "PURPLESUITE_INSTANCE_ID is required in hybrid mode.",
    ],
    [
      { ...dummyHybrid, PURPLESUITE_INSTANCE_ID: "invalid/id" },
      "PURPLESUITE_INSTANCE_ID must be a valid instance identifier.",
    ],
    [
      { ...dummyHybrid, PURPLESUITE_API_TOKEN: "" },
      "PURPLESUITE_API_TOKEN is required in hybrid mode.",
    ],
    [
      { ...dummyHybrid, PURPLESUITE_API_TOKEN: "Bearer dummy" },
      "PURPLESUITE_API_TOKEN must be a bare token without whitespace.",
    ],
    [
      {
        ...dummyHybrid,
        PURPLESUITE_API_BASE_URL: "https://example.invalid/api/purple-suite",
      },
      "PURPLESUITE_API_BASE_URL must be the verified PurpleSuite HTTPS API base URL.",
    ],
    [{ DB_PATH: "invalid\npath" }, "DB_PATH must be a valid SQLite file path."],
  ] as const) {
    assert.throws(
      () => loadServerConfig(input, absent),
      (error) =>
        error instanceof ConfigurationError && error.message === message,
    );
  }
  const hybrid = loadServerConfig(dummyHybrid, absent);
  assert.equal(hybrid.sourceMode, "hybrid");
  assert.equal(basename(hybrid.databasePath), "pov-hybrid.sqlite");
});

test("server entry fails cleanly and omits rejected configuration values from logs", () => {
  const rejectedValue = "invalid-port-sentinel";
  const entry = fileURLToPath(new URL("../src/server.ts", import.meta.url));
  const result = spawnSync(process.execPath, [entry], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...dummyHybrid,
      NODE_ENV: "test",
      PORT: rejectedValue,
    },
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Configuration error: PORT must be an integer from 0 to 65535\./,
  );
  for (const value of [
    rejectedValue,
    dummyHybrid.PURPLESUITE_INSTANCE_ID,
    dummyHybrid.PURPLESUITE_API_TOKEN,
  ]) {
    assert.equal((result.stdout + result.stderr).includes(value), false);
  }
});

test("rejects cross-mode reuse and keeps a legacy scaffold database in offline mode", (t) => {
  const dir = temporaryDirectory(t);
  const legacyPath = join(dir, "legacy.sqlite");
  const legacy = new DatabaseSync(legacyPath);
  try {
    legacy.exec(
      "CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    legacy
      .prepare("INSERT INTO app_metadata VALUES (?, ?)")
      .run("initialized_at", "2026-01-01T00:00:00.000Z");
  } finally {
    legacy.close();
  }
  assert.throws(() => openDatabase(legacyPath, "hybrid"), DatabaseModeError);
  const offline = openDatabase(legacyPath);
  try {
    const read = offline.prepare(
      "SELECT value FROM app_metadata WHERE key = ?",
    );
    assert.equal(read.get("source_mode")?.value, "offline");
    assert.equal(read.get("initialized_at")?.value, "2026-01-01T00:00:00.000Z");
  } finally {
    offline.close();
  }
  const hybridPath = join(dir, "hybrid.sqlite");
  openDatabase(hybridPath, "hybrid").close();
  assert.throws(() => openDatabase(hybridPath), DatabaseModeError);
  openDatabase(hybridPath, "hybrid").close();
});
