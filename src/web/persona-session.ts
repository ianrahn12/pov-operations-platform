import { randomUUID } from "node:crypto";
import {
  type ErrorRequestHandler,
  json,
  type Request,
  type RequestHandler,
  type Response,
  Router,
} from "express";
import { type Actor, isAdministrator } from "../authorization/policy.ts";
import type { PersonaSession, PersonaSummary } from "../contracts/session.ts";

const cookieName = "pov_mvp_persona";
const durationMs = 8 * 60 * 60 * 1000;
const maxSessions = 512;

type Persona = { summary: PersonaSummary; actor: Actor };

export type PersonaDirectory = {
  list(): readonly PersonaSummary[];
  find(id: string): Persona | undefined;
};

type Options = {
  workspaceAllowed(request: Request): boolean;
  secureCookies: boolean;
  sessionScope?: (request: Request) => string | undefined;
  now?: () => number;
};

function readToken(request: Request): string | undefined {
  const entries = (request.get("cookie") ?? "").split(";").flatMap((part) => {
    const item = part.trim();
    return item.startsWith(`${cookieName}=`)
      ? [item.slice(cookieName.length + 1)]
      : [];
  });
  return entries.length === 1 ? entries[0] : undefined;
}

function sessionView(persona?: Persona): PersonaSession {
  return {
    persona: persona?.summary ?? null,
    capabilities: {
      administration: persona ? isAdministrator(persona.actor) : false,
      teamWorkspace:
        persona?.actor.role === "manager" ||
        persona?.actor.role === "executive",
    },
  };
}

export function createPersonaSessions(
  directory: PersonaDirectory,
  options: Options,
) {
  const now = options.now ?? Date.now;
  const sessions = new Map<
    string,
    { personaId: string; expires: number; scope: string | undefined }
  >();
  const router = Router();

  function select(
    persona: Persona,
    request: Request,
    response: Response,
    scope = options.sessionScope?.(request),
  ) {
    const timestamp = now();
    const previous = readToken(request);
    if (previous) sessions.delete(previous);
    for (const [key, session] of sessions) {
      if (session.expires <= timestamp) sessions.delete(key);
    }
    if (sessions.size >= maxSessions) {
      const oldest = sessions.keys().next().value;
      if (oldest) sessions.delete(oldest);
    }

    const token = randomUUID();
    sessions.set(token, {
      personaId: persona.actor.id,
      expires: timestamp + durationMs,
      scope,
    });
    response.cookie(cookieName, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: options.secureCookies,
      path: "/",
      maxAge: durationMs,
    });
  }

  function current(request: Request): Persona | undefined {
    if (!options.workspaceAllowed(request)) return undefined;
    const token = readToken(request);
    if (!token) return undefined;
    const session = sessions.get(token);
    if (!session) return undefined;
    if (options.sessionScope && session.scope !== options.sessionScope(request))
      return undefined;
    const persona =
      session.expires > now() ? directory.find(session.personaId) : undefined;
    if (!persona) sessions.delete(token);
    return persona;
  }

  const guard: RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (!options.workspaceAllowed(request)) {
      response.status(401).json({ error: "workspace_sign_in_required" });
      return;
    }
    next();
  };

  const requireJson: RequestHandler = (request, response, next) => {
    if (!request.is("application/json")) {
      response.status(415).json({ error: "expected_json" });
      return;
    }
    next();
  };

  router.get("/personas", guard, (_request, response) => {
    response.json({ personas: directory.list() });
  });

  router.get("/session", guard, (request, response) => {
    response.json(sessionView(current(request)));
  });

  router.post(
    "/session",
    guard,
    requireJson,
    json({ limit: "8kb" }),
    (request, response) => {
      const body: unknown = request.body;
      const id =
        body && typeof body === "object" && "personaId" in body
          ? body.personaId
          : undefined;
      const persona =
        typeof id === "string" && id.length <= 128
          ? directory.find(id)
          : undefined;
      if (!persona) {
        response.status(400).json({ error: "invalid_persona" });
        return;
      }

      select(persona, request, response);
      response.json(sessionView(persona));
    },
  );

  const jsonError: ErrorRequestHandler = (error, _request, response, next) => {
    if (error?.type === "entity.too.large") {
      response.status(413).json({ error: "request_too_large" });
    } else if (error?.type === "entity.parse.failed") {
      response.status(400).json({ error: "invalid_json" });
    } else {
      next(error);
    }
  };
  router.use(jsonError);

  return {
    router,
    startExecutive(request: Request, response: Response, scope: string) {
      const summary = directory.list().find(({ role }) => role === "executive");
      const persona = summary && directory.find(summary.id);
      if (persona?.actor.role !== "executive") return false;
      // The request still carries the previous parent cookie during sign-in.
      select(persona, request, response, scope);
      return true;
    },
    workspaceAllowed: options.workspaceAllowed,
    actor: (request: Request) => current(request)?.actor,
  };
}
