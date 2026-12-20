import {
  type ErrorRequestHandler,
  json,
  type Request,
  type RequestHandler,
  Router,
} from "express";
import type { createFirstFixtureSync } from "../application/fixture-sync.ts";
import {
  type createRegistry,
  requireAdministrator,
  WorkspaceError,
} from "../application/registry.ts";
import type { Actor } from "../authorization/policy.ts";
import type { AcknowledgmentStatus, ClosureOutcome } from "../contracts/pov.ts";
import type { createPersonaSessions } from "./persona-session.ts";

export type Workspace = {
  sessions: ReturnType<typeof createPersonaSessions>;
  registry: ReturnType<typeof createRegistry>;
  integrations: ReturnType<typeof createFirstFixtureSync>;
};

function body(request: Request): Record<string, unknown> {
  const value: unknown = request.body;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WorkspaceError(400, "invalid_body");
  return value as Record<string, unknown>;
}

function textField(value: unknown, limit: number, code: string) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit)
    throw new WorkspaceError(400, code);
  return value.trim();
}

function optionalText(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string" && !value.trim()) return null;
  return textField(value, 1500, "invalid_evidence");
}

function outcome(value: unknown): ClosureOutcome {
  if (
    value === "technical_win" ||
    value === "technical_loss" ||
    value === "inconclusive" ||
    value === "cancelled"
  )
    return value;
  throw new WorkspaceError(400, "invalid_outcome");
}

function dateField(value: unknown) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    )
      return value;
  }
  throw new WorkspaceError(400, "invalid_completion_date");
}

function acknowledgment(value: unknown): AcknowledgmentStatus {
  if (value === "received" || value === "pending" || value === "not_recorded")
    return value;
  throw new WorkspaceError(400, "invalid_acknowledgment");
}

export function workspaceRouter({
  sessions,
  registry,
  integrations,
}: Workspace) {
  const router = Router();
  const actor = (request: Request): Actor => {
    const selected = sessions.actor(request);
    if (!selected) throw new WorkspaceError(401, "persona_required");
    return selected;
  };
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

  router.use(sessions.router);
  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  router.get("/povs", (request, response) => {
    response.json(registry.index(actor(request)));
  });
  router.post("/povs", ...parse, (request, response) => {
    const selected = actor(request);
    const data = body(request);
    if (data.type !== "traditional" && data.type !== "labs")
      throw new WorkspaceError(400, "invalid_pov_type");
    const result = registry.register(selected, {
      opportunityId: textField(data.opportunityId, 128, "invalid_opportunity"),
      name: textField(data.name, 120, "invalid_pov_name"),
      type: data.type,
    });
    response.status(201).json(result);
  });
  router.get("/povs/:id", (request, response) => {
    response.json(registry.detail(actor(request), request.params.id));
  });
  router.put("/povs/:id/staffing", ...parse, (request, response) => {
    const selected = actor(request);
    const id = textField(request.params.id, 128, "invalid_pov_id");
    response.json(
      registry.assign(
        selected,
        id,
        textField(body(request).primeSeId, 128, "invalid_prime_se"),
      ),
    );
  });
  router.post("/povs/:id/closure", ...parse, (request, response) => {
    const selected = actor(request);
    const id = textField(request.params.id, 128, "invalid_pov_id");
    const data = body(request);
    const selectedOutcome = outcome(data.outcome);
    const rationale = textField(data.rationale, 1500, "invalid_rationale");
    let evidence: Parameters<typeof registry.close>[2]["evidence"] = null;
    if (selectedOutcome === "technical_win") {
      const acknowledgmentStatus = acknowledgment(data.acknowledgmentStatus);
      const acknowledgmentEvidence = optionalText(data.acknowledgmentEvidence);
      if (acknowledgmentStatus === "received" && !acknowledgmentEvidence)
        throw new WorkspaceError(400, "acknowledgment_evidence_required");
      evidence = {
        acknowledgmentStatus,
        acknowledgmentEvidence,
        supportingNotes: optionalText(data.supportingNotes) ?? rationale,
        objections: optionalText(data.objections),
        commercialNextSteps: optionalText(data.commercialNextSteps),
      };
    }
    response.json(
      registry.close(selected, id, {
        outcome: selectedOutcome,
        completedOn: dateField(data.completedOn),
        rationale,
        evidence,
      }),
    );
  });
  router.get("/integrations", admin, (request, response) => {
    response.json(integrations.status(actor(request)));
  });
  router.post(
    "/integrations/eval-instances/sync",
    admin,
    ...parse,
    async (request, response) => {
      response.json(await integrations.sync(actor(request)));
    },
  );
  router.get("/settings", admin, (request, response) => {
    response.json(registry.settings(actor(request)));
  });

  const errors: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof WorkspaceError) {
      response.status(error.status).json({ error: error.code });
    } else if (error?.type === "entity.too.large") {
      response.status(413).json({ error: "request_too_large" });
    } else if (error?.type === "entity.parse.failed") {
      response.status(400).json({ error: "invalid_json" });
    } else {
      response.status(500).json({ error: "workspace_unavailable" });
    }
  };
  router.use(errors);
  return router;
}
