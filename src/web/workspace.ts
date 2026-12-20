import {
  type ErrorRequestHandler,
  json,
  type Request,
  type RequestHandler,
  Router,
} from "express";
import {
  type createRegistry,
  requireAdministrator,
  WorkspaceError,
} from "../application/registry.ts";
import type { createReporting } from "../application/reporting.ts";
import type { createWorkspaceSources } from "../application/workspace-sources.ts";
import type { Actor } from "../authorization/policy.ts";
import type {
  AcknowledgmentStatus,
  ClosureOutcome,
  DataMode,
  RiskRoute,
} from "../contracts/pov.ts";
import type { ExecutionInput } from "../contracts/registry.ts";
import type { createPersonaSessions } from "./persona-session.ts";
import { reportingRouter } from "./reporting.ts";
import { sourcesRouter } from "./sources.ts";

export type Workspace = {
  sessions: ReturnType<typeof createPersonaSessions>;
  registry: ReturnType<typeof createRegistry>;
  integrations: ReturnType<typeof createWorkspaceSources>;
  reporting: ReturnType<typeof createReporting>;
  sourceMode: DataMode;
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

function optionalText(value: unknown, code = "invalid_evidence") {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string" && !value.trim()) return null;
  return textField(value, 1500, code);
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

function dateField(value: unknown, code = "invalid_completion_date") {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    )
      return value;
  }
  throw new WorkspaceError(400, code);
}

function nullableDate(value: unknown) {
  return value === null || value === "" || value === undefined
    ? null
    : dateField(value, "invalid_execution_date");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WorkspaceError(400, "invalid_body");
  return value as Record<string, unknown>;
}

function execution(data: Record<string, unknown>): ExecutionInput {
  const { lifecycle, productIds, criteria } = data;
  if (
    lifecycle !== "planned" &&
    lifecycle !== "active" &&
    lifecycle !== "on_hold"
  )
    throw new WorkspaceError(400, "invalid_lifecycle");
  if (
    !Array.isArray(productIds) ||
    productIds.length > 100 ||
    !Array.isArray(criteria) ||
    criteria.length > 50
  )
    throw new WorkspaceError(400, "invalid_execution");
  return {
    name: textField(data.name, 120, "invalid_pov_name"),
    lifecycle,
    actualStartOn: nullableDate(data.actualStartOn),
    plannedStartOn: nullableDate(data.plannedStartOn),
    targetCompletionOn: nullableDate(data.targetCompletionOn),
    scope: optionalText(data.scope, "invalid_scope"),
    risks: optionalText(data.risks, "invalid_risks"),
    nextSteps: optionalText(data.nextSteps, "invalid_next_steps"),
    productIds: productIds.map((id) => textField(id, 128, "invalid_product")),
    criteria: criteria.map((value) => {
      const item = object(value);
      if (typeof item.mandatory !== "boolean")
        throw new WorkspaceError(400, "invalid_criterion");
      return {
        text: textField(item.text, 1500, "invalid_criterion"),
        target: optionalText(item.target),
        mandatory: item.mandatory,
        result: optionalText(item.result),
        evidence: optionalText(item.evidence),
      };
    }),
  };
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
  reporting,
  sourceMode,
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

  router.use((request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (!sessions.workspaceAllowed(request))
      throw new WorkspaceError(401, "workspace_sign_in_required");
    next();
  });
  router.use(sessions.router);
  router.get("/workspace-mode", (_request, response) => {
    response.json({ mode: sourceMode });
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
    const data = body(request);
    response.json(
      registry.assign(
        selected,
        id,
        data.primeSeId === null
          ? null
          : textField(data.primeSeId, 128, "invalid_prime_se"),
        data.teamId === undefined
          ? undefined
          : textField(data.teamId, 128, "invalid_team"),
      ),
    );
  });
  router.put("/povs/:id/contributors/:seId", ...parse, (request, response) => {
    const selected = actor(request);
    const { kind } = body(request);
    if (kind !== null && kind !== "servicenow_se" && kind !== "collaborator")
      throw new WorkspaceError(400, "invalid_contributor_kind");
    response.json(
      registry.contributor(
        selected,
        textField(request.params.id, 128, "invalid_pov_id"),
        textField(request.params.seId, 128, "invalid_contributor"),
        kind,
      ),
    );
  });
  router.put("/povs/:id/effort/:date", ...parse, (request, response) => {
    const selected = actor(request);
    const { minutes, seId } = body(request);
    if (
      typeof minutes !== "number" ||
      !Number.isSafeInteger(minutes) ||
      minutes < 0
    )
      throw new WorkspaceError(400, "invalid_effort_minutes");
    response.json(
      registry.effort(
        selected,
        textField(request.params.id, 128, "invalid_pov_id"),
        {
          workDate: dateField(request.params.date, "invalid_work_date"),
          minutes,
          seId:
            seId === undefined
              ? undefined
              : textField(seId, 128, "invalid_contributor"),
        },
      ),
    );
  });
  router.put(
    "/povs/:id/execution",
    jsonOnly,
    json({ limit: "512kb" }),
    (request, response) => {
      const selected = actor(request);
      response.json(
        registry.editExecution(
          selected,
          textField(request.params.id, 128, "invalid_pov_id"),
          execution(body(request)),
        ),
      );
    },
  );
  router.put("/povs/:id/risk", ...parse, (request, response) => {
    const selected = actor(request);
    const { reason } = body(request);
    response.json(
      registry.risk(
        selected,
        textField(request.params.id, 128, "invalid_pov_id"),
        reason === null ? null : textField(reason, 1500, "invalid_risk_reason"),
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
  router.get("/settings", admin, (request, response) => {
    response.json(registry.settings(actor(request)));
  });
  router.put(
    "/settings/risk-rules/:id",
    admin,
    ...parse,
    (request, response) => {
      const { enabled, severity, threshold, routing } = body(request);
      const routes: RiskRoute[] = [
        "prime_se",
        "manager",
        "team_queue",
        "admin_queue",
      ];
      if (
        typeof enabled !== "boolean" ||
        (severity !== "high" && severity !== "medium") ||
        (threshold !== null &&
          (typeof threshold !== "number" ||
            !Number.isSafeInteger(threshold) ||
            threshold < 0)) ||
        !Array.isArray(routing) ||
        routing.length === 0 ||
        routing.length > routes.length ||
        routing.some((route) => !routes.includes(route))
      )
        throw new WorkspaceError(400, "invalid_risk_rule");
      response.json(
        registry.configureRiskRule(actor(request), {
          id: textField(request.params.id, 128, "invalid_risk_rule"),
          enabled,
          severity,
          threshold,
          routing: [...new Set<RiskRoute>(routing)],
        }),
      );
    },
  );
  router.get("/workspaces/my", (request, response) => {
    response.json(registry.workspace(actor(request), "my"));
  });
  router.get("/workspaces/team", (request, response) => {
    response.json(registry.workspace(actor(request), "team"));
  });
  router.get("/notifications", (request, response) => {
    response.json(registry.notifications(actor(request)));
  });
  router.put("/notifications/:id", ...parse, (request, response) => {
    const selected = actor(request);
    const { action, reason } = body(request);
    if (action !== "acknowledge" && action !== "resolve")
      throw new WorkspaceError(400, "invalid_notification_action");
    response.json(
      registry.notifications(selected, {
        id: textField(request.params.id, 128, "invalid_notification"),
        action,
        reason: optionalText(reason),
      }),
    );
  });

  router.use(sourcesRouter(integrations, actor));
  router.use(reportingRouter(reporting, sessions.actor));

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
