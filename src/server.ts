import { createServer } from "node:http";
import { ConfigurationError, loadServerConfig } from "./config.ts";
import { DatabaseModeError, openDatabase } from "./db/database.ts";
import { createApp } from "./web/app.ts";

function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}

function start() {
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

  const server = createServer(createApp(database));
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

start();
