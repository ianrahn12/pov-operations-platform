import { createServer } from "node:http";
import { createRegistry } from "./application/registry.ts";
import { createReporting } from "./application/reporting.ts";
import {
  createWorkspaceSources,
  initializeSourceWorkspace,
} from "./application/workspace-sources.ts";
import { ConfigurationError, loadServerConfig } from "./config.ts";
import { DatabaseModeError, openDatabase } from "./db/database.ts";
import { fixturePersonaDirectory } from "./db/fixture-seed.ts";
import { registryStore } from "./db/registry-store.ts";
import { reportingStore } from "./db/reporting-store.ts";
import { evaluatePovHealth } from "./domain/registry-health.ts";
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
  const loopbackHosts = ["127.0.0.1", "::1", "[::1]", "localhost"];
  if (loopbackHosts.includes(config.host.toLowerCase())) {
    try {
      await initializeSourceWorkspace(database);
      const store = registryStore(database);
      workspace = {
        sessions: createPersonaSessions(fixturePersonaDirectory(database), {
          workspaceAllowed: (request) =>
            loopbackHosts.includes(request.hostname?.toLowerCase()),
          secureCookies: false,
        }),
        sourceMode: config.sourceMode,
        registry: createRegistry(store, { sourceMode: config.sourceMode }),
        integrations: createWorkspaceSources(database, config),
        reporting: createReporting(reportingStore(database), () => {
          const today = new Date().toISOString().slice(0, 10);
          const rules = store.riskRules();
          return (povId) => {
            const input = store.healthInputs(povId);
            const health =
              input && evaluatePovHealth(input, today, rules).health;
            return {
              atRisk:
                health && health !== "not_assessed"
                  ? health === "at_risk"
                  : null,
              reconciliation: input?.reconciliation ?? null,
              complete: input
                ? input.registryComplete && input.reconciliation === "complete"
                : null,
            };
          };
        }),
      };
    } catch {
      database.close();
      fail("Workspace could not be initialized.");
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
