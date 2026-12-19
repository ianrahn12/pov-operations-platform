import { createServer } from "node:http";
import { createFirstFixtureSync } from "./application/fixture-sync.ts";
import { createRegistry } from "./application/registry.ts";
import { ConfigurationError, loadServerConfig } from "./config.ts";
import { DatabaseModeError, openDatabase } from "./db/database.ts";
import { fixtureEvalStore } from "./db/fixture-eval-store.ts";
import {
  fixturePersonaDirectory,
  initializeOfflineFixtures,
} from "./db/fixture-seed.ts";
import { registryStore } from "./db/registry-store.ts";
import { createFixtureSourceAdapters } from "./sources/fixtures.ts";
import { createApp } from "./web/app.ts";
import { createPersonaSessions } from "./web/persona-session.ts";
import type { Workspace } from "./web/workspace.ts";

function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}

async function start() {
  let config: ReturnType<typeof loadServerConfig>;
  try {
    config = loadServerConfig();
  } catch (error) {
    fail(
      error instanceof ConfigurationError
        ? `Configuration error: ${error.message}`
        : "Configuration could not be loaded.",
    );
    return;
  }

  let database: ReturnType<typeof openDatabase>;
  try {
    database = openDatabase(config.databasePath, config.sourceMode);
  } catch (error) {
    fail(
      error instanceof DatabaseModeError
        ? error.message
        : "Database could not be opened. Check DB_PATH and its permissions.",
    );
    return;
  }

  let workspace: Workspace | undefined;
  const loopback = ["127.0.0.1", "::1", "localhost"].includes(config.host);
  if (config.sourceMode === "offline" && loopback) {
    try {
      await initializeOfflineFixtures(database);
      const store = registryStore(database);
      workspace = {
        sessions: createPersonaSessions(fixturePersonaDirectory(database), {
          workspaceAllowed: () => true,
          secureCookies: false,
        }),
        registry: createRegistry(store),
        integrations: createFirstFixtureSync(
          fixtureEvalStore(database),
          store,
          createFixtureSourceAdapters("servicenow").evalInstances,
        ),
      };
    } catch {
      database.close();
      fail("Offline fixture baseline could not be initialized.");
      return;
    }
  }
  const server = createServer(createApp(database, undefined, workspace));
  server.once("error", () => {
    fail(
      "Server could not listen. Check HOST and PORT and whether the port is already in use.",
    );
    database.close();
  });

  server.listen(config.port, config.host, () => {
    const address = server.address();
    if (address && typeof address !== "string") {
      console.log(
        `POV Operations Platform listening on port ${address.port} (${config.sourceMode})`,
      );
    }
  });

  function stop() {
    server.close(() => database.close());
  }

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

void start();
