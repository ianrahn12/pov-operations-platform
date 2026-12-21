import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import express, { type Express, type RequestHandler } from "express";
import { isAdministrator } from "../authorization/policy.ts";
import type { BootstrapInfo } from "../contracts/bootstrap.ts";
import { isDatabaseReady, readDatabaseInitializedAt } from "../db/database.ts";
import { type Workspace, workspaceRouter } from "./workspace.ts";
import type { DemoAccess } from "./demo-access.ts";

export function createApp(
  database: DatabaseSync,
  clientDirectory = fileURLToPath(
    new URL("../../dist/client", import.meta.url),
  ),
  workspace?: Workspace,
  demoAccess?: DemoAccess,
  commit?: string,
): Express {
  const app = express();
  app.disable("x-powered-by");

  app.get("/healthz", (_request, response) => {
    const ready = isDatabaseReady(database);
    response.set("Cache-Control", "no-store");
    response.status(ready ? 200 : 503).json({
      status: ready ? "ok" : "unavailable",
      ...(commit ? { commit } : {}),
    });
  });
  if (demoAccess) {
    app.set("trust proxy", 1);
    app.use(demoAccess.router);
  }
  app.get("/api/access", (_request, response) => {
    response
      .set("Cache-Control", "no-store")
      .json({ sharedSignIn: Boolean(demoAccess) });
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

  if (workspace) app.use("/api", workspaceRouter(workspace));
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
  const sendClient: RequestHandler = (_request, response, next) => {
    // A no-referrer policy can make the native sign-out POST send Origin: null.
    response.sendFile(
      join(clientDirectory, "index.html"),
      demoAccess ? { headers: { "Referrer-Policy": "same-origin" } } : {},
      (error) => {
        if (!error) return;
        if ("code" in error && error.code === "ENOENT") {
          response
            .status(503)
            .type("text")
            .send("Client build unavailable. Run npm run build.");
        } else {
          next(error);
        }
      },
    );
  };
  app.get(["/", "/status"], sendClient);
  if (workspace) {
    const workspacePage: RequestHandler = (request, response, next) => {
      response.set("Cache-Control", "no-store");
      if (!workspace.sessions.workspaceAllowed(request)) {
        response.status(401).type("text").send("Workspace sign-in required");
        return;
      }
      sendClient(request, response, next);
    };
    app.get(
      ["/povs", "/povs/:id", "/my-workspace", "/notifications", "/reporting"],
      workspacePage,
    );
    app.get("/team-workspace", (request, response, next) => {
      response.set("Cache-Control", "no-store");
      const actor = workspace.sessions.actor(request);
      if (actor?.role !== "manager" && actor?.role !== "executive") {
        response
          .status(actor ? 403 : 401)
          .type("text")
          .send("Team workspace is not available in this view.");
        return;
      }
      workspacePage(request, response, next);
    });
    app.get(["/integrations", "/settings"], (request, response, next) => {
      response.set("Cache-Control", "no-store");
      const actor = workspace.sessions.actor(request);
      if (!actor || !isAdministrator(actor)) {
        response
          .status(actor ? 403 : 401)
          .type("text")
          .send(
            actor
              ? "Administrator access required"
              : "Choose a view on the home page first",
          );
        return;
      }
      workspacePage(request, response, next);
    });
  }
  app.use((_request, response) => {
    response.status(404).type("text").send("Not found");
  });

  return app;
}
