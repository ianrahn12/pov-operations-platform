import { json, type Request, type RequestHandler, Router } from "express";
import {
  requireAdministrator,
  WorkspaceError,
} from "../application/registry.ts";
import {
  type createWorkspaceSources,
  sourceSystems,
} from "../application/workspace-sources.ts";
import type { Actor } from "../authorization/policy.ts";
import type { SourceSystem } from "../contracts/sources.ts";

const paths: Record<string, SourceSystem> = {
  "purple-crm": "purple_crm",
  "purple-pages": "purple_pages",
  "eval-instances": "eval_instances",
  labs: "labs",
};

function data(request: Request) {
  const body: unknown = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new WorkspaceError(400, "invalid_body");
  return body as Record<string, unknown>;
}

function decision(request: Request) {
  const { disposition, reason, povId } = data(request);
  if (
    disposition !== "link" &&
    disposition !== "unlink" &&
    disposition !== "dismiss"
  ) {
    throw new WorkspaceError(400, "invalid_source_disposition");
  }
  if (
    typeof reason !== "string" ||
    !reason.trim() ||
    reason.trim().length > 500
  ) {
    throw new WorkspaceError(400, "source_resolution_reason_required");
  }
  if (
    povId !== undefined &&
    (typeof povId !== "string" || !povId.trim() || povId.length > 4096)
  ) {
    throw new WorkspaceError(400, "invalid_pov_id");
  }
  return { disposition, reason: reason.trim(), povId } as {
    disposition: "link" | "unlink" | "dismiss";
    reason: string;
    povId?: string;
  };
}

function param(request: Request, key: string) {
  const value = request.params[key];
  if (typeof value !== "string" || !value || value.length > 4096)
    throw new WorkspaceError(400, "invalid_source_identifier");
  return value;
}

export function sourcesRouter(
  integrations: ReturnType<typeof createWorkspaceSources>,
  actor: (request: Request) => Actor,
) {
  const router = Router();
  const admin: RequestHandler = (request, _response, next) => {
    requireAdministrator(actor(request));
    next();
  };
  const jsonOnly: RequestHandler = (request, _response, next) => {
    if (!request.is("application/json"))
      throw new WorkspaceError(415, "expected_json");
    next();
  };
  const parse = [jsonOnly, json({ limit: "8kb" })];
  router.get("/integrations", admin, (request, response) => {
    response.json(integrations.status(actor(request)));
  });
  router.post(
    "/integrations/:source/sync",
    admin,
    ...parse,
    async (request, response) => {
      const slug = param(request, "source");
      const source = Object.hasOwn(paths, slug) ? paths[slug] : undefined;
      const action = data(request).action ?? "sync";
      if (!source) throw new WorkspaceError(404, "source_not_found");
      if (
        action !== "sync" &&
        (source !== "eval_instances" ||
          (action !== "advance" && action !== "replay"))
      ) {
        throw new WorkspaceError(400, "invalid_source_action");
      }
      response.json(await integrations.sync(actor(request), source, action));
    },
  );
  router.post(
    "/integrations/issues/:issueId",
    admin,
    ...parse,
    (request, response) => {
      response.json(
        integrations.resolveIssue(
          actor(request),
          param(request, "issueId"),
          decision(request),
        ),
      );
    },
  );
  router.get("/povs/:povId/sources", (request, response) => {
    response.json(
      integrations.povSources(actor(request), request.params.povId),
    );
  });
  router.post(
    "/povs/:povId/source-issues/:issueId",
    ...parse,
    (request, response) => {
      response.json(
        integrations.resolveIssue(
          actor(request),
          param(request, "issueId"),
          decision(request),
          param(request, "povId"),
        ),
      );
    },
  );
  router.post(
    "/povs/:povId/sources/:source/:externalId",
    ...parse,
    (request, response) => {
      const povId = param(request, "povId");
      const source = param(request, "source");
      const externalId = param(request, "externalId");
      if (!sourceSystems.includes(source as SourceSystem))
        throw new WorkspaceError(404, "source_not_found");
      response.json(
        integrations.resolution(
          actor(request),
          { source: source as SourceSystem, externalId },
          decision(request),
          povId,
        ),
      );
    },
  );
  router.post("/settings/reset", admin, ...parse, async (request, response) => {
    response.json(
      await integrations.reset(actor(request), data(request).confirmation),
    );
  });
  for (const action of ["link", "apply"] as const) {
    router.post(
      `/povs/:povId/plans/:externalId/${action}`,
      ...parse,
      (request, response) => {
        const input = data(request);
        const { expectedRevision, expectedWorkspaceRevision, reason } = input;
        if (
          (expectedRevision !== null &&
            (typeof expectedRevision !== "string" ||
              expectedRevision.length > 4096)) ||
          typeof reason !== "string" ||
          !reason.trim() ||
          reason.trim().length > 500
        )
          throw new WorkspaceError(400, "invalid_plan_selection");
        const selected = { expectedRevision, reason: reason.trim() };
        const povId = param(request, "povId");
        const externalId = param(request, "externalId");
        if (action === "apply") {
          if (
            typeof expectedWorkspaceRevision !== "string" ||
            !/^[a-f0-9]{64}$/.test(expectedWorkspaceRevision)
          )
            throw new WorkspaceError(400, "invalid_workspace_revision");
          response.json(
            integrations.applyPlan(actor(request), povId, externalId, {
              ...selected,
              expectedWorkspaceRevision,
            }),
          );
        } else
          response.json(
            integrations.linkPlan(actor(request), povId, externalId, selected),
          );
      },
    );
  }
  return router;
}
