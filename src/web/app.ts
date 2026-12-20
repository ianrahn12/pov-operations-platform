import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import type { BootstrapInfo } from "../contracts/bootstrap.ts";
import { isDatabaseReady, readDatabaseInitializedAt } from "../db/database.ts";

export function createApp(
  database: DatabaseSync,
  clientDirectory = fileURLToPath(
    new URL("../../dist/client", import.meta.url),
  ),
): Express {
  const app = express();
  app.disable("x-powered-by");

  app.get("/healthz", (_request, response) => {
    const ready = isDatabaseReady(database);
    response.set("Cache-Control", "no-store");
    response
      .status(ready ? 200 : 503)
      .json({ status: ready ? "ok" : "unavailable" });
  });

  app.get("/api/bootstrap", (_request, response) => {
    const initializedAt = readDatabaseInitializedAt(database);
    response.set("Cache-Control", "no-store");
    if (initializedAt === undefined) {
      response.status(503).json({ error: "database_unavailable" });
      return;
    }
    const info: BootstrapInfo = { initializedAt };
    response.json(info);
  });

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "not_found" });
  });

  app.use(
    "/assets",
    express.static(join(clientDirectory, "assets"), {
      index: false,
      redirect: false,
    }),
  );
  app.get(["/", "/status"], (_request, response, next) => {
    response.sendFile(join(clientDirectory, "index.html"), (error) => {
      if (!error) return;
      if ("code" in error && error.code === "ENOENT") {
        response
          .status(503)
          .type("text")
          .send("Client build unavailable. Run npm run build.");
      } else {
        next(error);
      }
    });
  });
  app.use((_request, response) => {
    response.status(404).type("text").send("Not found");
  });

  return app;
}
