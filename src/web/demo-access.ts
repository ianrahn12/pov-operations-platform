import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
  type Response,
  Router,
  urlencoded,
} from "express";
import type { HostedDemoConfig } from "../config.ts";

const cookieName = "__Host-pov_demo";
export const demoSessionLifetimeMs = 8 * 60 * 60 * 1000;
const loginWindowMs = 60 * 1000;
const maxLoginAttempts = 10;
const maxSessions = 512;

function cookie(request: Request) {
  const values = (request.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + "="))
    .map((part) => part.slice(cookieName.length + 1));
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0])
    ? values[0]
    : undefined;
}

function signInPage(failed = false) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in | Factory | POV Operations Platform</title><link rel="stylesheet" href="/sign-in.css"></head><body><main>
<section class="sign-in-card" aria-labelledby="sign-in-heading">
<header class="brand-lockup"><p class="brand">Factory</p><p class="brand-context">POV Operations Platform</p></header>
<h1 id="sign-in-heading">Sign in</h1><p class="intro">Enter your access code to continue.</p>
${failed ? '<p class="sign-in-error" role="alert">Sign-in could not be completed. Check your access code or try again later.</p>' : ""}
<form method="post" action="/sign-in"><label for="access-code">Access code</label><input id="access-code" type="password" name="password" autocomplete="current-password" required maxlength="256"><button type="submit">Sign in</button></form>
</section>
</main></body></html>`;
}

function sendSignInPage(response: Response, status: number, failed = false) {
  // A no-referrer form navigation can send Origin: null, which the POST gate rejects.
  response
    .set("Referrer-Policy", "same-origin")
    .status(status)
    .type("html")
    .send(signInPage(failed));
}

export function createDemoAccess(
  config: HostedDemoConfig,
  options: {
    now?: () => number;
    onSignIn?: (request: Request, response: Response, scope: string) => boolean;
  } = {},
) {
  const now = options.now ?? Date.now;
  const origin = new URL(config.origin);
  const salt = randomBytes(16);
  const passwordHash = scryptSync(config.password, salt, 32);
  const sessions = new Map<string, { expires: number }>();
  let windowStart = now();
  let attempts = 0;
  const router = Router();
  const cookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "strict" as const,
    path: "/",
  };

  function requestAllowed(request: Request) {
    // Hosted mode is served only behind Railway's TLS-terminating edge, which sets one
    // X-Forwarded-Proto value; a comma list means an untrusted client-supplied chain.
    const site = request.get("sec-fetch-site");
    const crossSiteNavigation =
      site === "cross-site" &&
      request.get("sec-fetch-mode") === "navigate" &&
      (request.method === "GET" || request.method === "HEAD");
    return (
      request.get("host")?.toLowerCase() === origin.host.toLowerCase() &&
      request.get("x-forwarded-proto") === "https" &&
      (site !== "cross-site" || crossSiteNavigation)
    );
  }

  function sessionId(request: Request) {
    if (!requestAllowed(request)) return undefined;
    const token = cookie(request);
    if (!token) return undefined;
    const entry = sessions.get(token);
    if (!entry) return undefined;
    if (entry.expires <= now()) {
      sessions.delete(token);
      return undefined;
    }
    return token;
  }

  const boundary: RequestHandler = (request, response, next) => {
    response.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "Strict-Transport-Security": "max-age=31536000",
    });
    if (!requestAllowed(request)) {
      response.status(403).json({ error: "demo_request_denied" });
      return;
    }
    if (
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      request.get("origin") !== origin.origin
    ) {
      response.status(403).json({ error: "demo_request_denied" });
      return;
    }
    next();
  };
  router.use(boundary);

  // Sign-in styles must load before a session exists, without relaxing the CSP.
  router.get("/sign-in.css", (_request, response) => {
    response.sendFile(fileURLToPath(new URL("./sign-in.css", import.meta.url)));
  });
  router.get("/sign-in", (_request, response) => sendSignInPage(response, 200));
  router.post(
    "/sign-in",
    (request, response, next) => {
      const at = now();
      if (at >= windowStart + loginWindowMs) {
        windowStart = at;
        attempts = 0;
      }
      if (++attempts > maxLoginAttempts) {
        sendSignInPage(response.set("Retry-After", "60"), 429, true);
        return;
      }
      if (!request.is("application/x-www-form-urlencoded")) {
        response.status(415).json({ error: "expected_form" });
        return;
      }
      next();
    },
    urlencoded({ extended: false, limit: "4kb", parameterLimit: 2 }),
    (request, response) => {
      const password: unknown = request.body?.password;
      const valid =
        typeof password === "string" &&
        password.length >= 32 &&
        password.length <= 256;
      const candidate = scryptSync(valid ? password : "invalid", salt, 32);
      if (!timingSafeEqual(candidate, passwordHash) || !valid) {
        sendSignInPage(response, 401, true);
        return;
      }
      const previous = cookie(request);
      if (previous) sessions.delete(previous);
      const at = now();
      for (const [token, session] of sessions)
        if (session.expires <= at) sessions.delete(token);
      if (sessions.size >= maxSessions) {
        const first = sessions.keys().next().value;
        if (first) sessions.delete(first);
      }
      const token = randomBytes(32).toString("base64url");
      sessions.set(token, { expires: at + demoSessionLifetimeMs });
      const initialized = options.onSignIn?.(request, response, token) ?? false;
      if (!initialized) response.clearCookie("pov_mvp_persona", cookieOptions);
      response.cookie(cookieName, token, {
        ...cookieOptions,
        maxAge: demoSessionLifetimeMs,
      });
      response.redirect(303, initialized ? "/my-workspace" : "/");
    },
  );

  router.post("/sign-out", (request, response) => {
    const token = cookie(request);
    if (token) sessions.delete(token);
    response.clearCookie(cookieName, cookieOptions);
    response.clearCookie("pov_mvp_persona", cookieOptions);
    response.redirect(303, "/sign-in");
  });
  router.use((request, response, next) => {
    if (sessionId(request)) {
      next();
      return;
    }
    if (request.path === "/api" || request.path.startsWith("/api/"))
      response.status(401).json({ error: "workspace_sign_in_required" });
    else sendSignInPage(response, 401);
  });
  const errors: ErrorRequestHandler = (error, _request, response, _next) => {
    response
      .status(error?.type === "entity.too.large" ? 413 : 400)
      .json({ error: "invalid_sign_in_request" });
  };
  router.use(errors);
  return {
    router,
    sessionId,
    workspaceAllowed: (request: Request) => sessionId(request) !== undefined,
  };
}

export type DemoAccess = ReturnType<typeof createDemoAccess>;
