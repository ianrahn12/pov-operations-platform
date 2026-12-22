import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { loadServerConfig, type HostedDemoConfig } from "../src/config.ts";
import { openDatabase } from "../src/db/database.ts";
import {
  initializeOfflineFixtures,
  fixturePersonaDirectory,
} from "../src/db/fixture-seed.ts";
import {
  PersistentStorageError,
  verifyPersistentStorage,
} from "../src/db/persistent-storage.ts";
import { createRegistry } from "../src/application/registry.ts";
import { createReporting } from "../src/application/reporting.ts";
import { reportingStore } from "../src/db/reporting-store.ts";
import { createWorkspaceSources } from "../src/application/workspace-sources.ts";
import { registryStore } from "../src/db/registry-store.ts";
import { createApp } from "../src/web/app.ts";
import {
  createDemoAccess,
  demoSessionLifetimeMs,
} from "../src/web/demo-access.ts";
import { createPersonaSessions } from "../src/web/persona-session.ts";
import { start } from "../src/server.ts";

const password = "fictional-shared-demo-passphrase-for-local-tests";
const origin = "https://demo.example.invalid";

function proxyRequest(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method: options.method,
        headers: options.headers as Record<string, string>,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const headers = new Headers();
          for (let i = 0; i < response.rawHeaders.length; i += 2)
            headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);
          resolve(
            new Response(Buffer.concat(chunks), {
              status: response.statusCode,
              headers,
            }),
          );
        });
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    request.end(options.body?.toString());
  });
}

function directory(t: TestContext, cleanup = true) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pov-hosted-guards-")));
  if (cleanup) t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function settings(dir: string): HostedDemoConfig {
  return { origin, password, persistentDirectory: dir, platformMountPath: dir };
}
function environment(dir: string): NodeJS.ProcessEnv {
  return {
    HOSTED_DEMO: "true",
    DEMO_ORIGIN: origin,
    DEMO_PASSWORD: password,
    PERSISTENT_DATA_DIR: dir,
    RAILWAY_VOLUME_MOUNT_PATH: dir,
    DB_PATH: join(dir, "offline.sqlite"),
    HOST: "0.0.0.0",
    PORT: "0",
  };
}

test("hosted configuration fails closed for missing access or absolute persistence settings", (t) => {
  const dir = directory(t);
  const env = environment(dir);
  const absent = join(dir, "absent.env");
  assert.equal(loadServerConfig(env, absent).hostedDemo?.origin, origin);
  for (const [key, value] of [
    ["HOSTED_DEMO", "yes"],
    ["DEMO_ORIGIN", ""],
    ["DEMO_ORIGIN", "http://demo.example.invalid"],
    ["DEMO_ORIGIN", "https://demo.example.invalid/path"],
    ["DEMO_PASSWORD", "short"],
    ["PERSISTENT_DATA_DIR", ""],
    ["RAILWAY_VOLUME_MOUNT_PATH", ""],
    ["DB_PATH", ""],
    ["DB_PATH", "relative.sqlite"],
  ])
    assert.throws(() => loadServerConfig({ ...env, [key]: value }, absent));
  assert.equal(
    loadServerConfig({ HOST: "0.0.0.0" }, absent).hostedDemo,
    undefined,
  );
});

test("persistent storage rejects missing, ephemeral, mismatched and escaped paths before SQLite creation", (t) => {
  const dir = directory(t);
  const config = settings(dir);
  const path = join(dir, "offline.sqlite");
  const mount = () => [dir];
  assert.throws(
    () =>
      verifyPersistentStorage(
        { ...config, persistentDirectory: join(dir, "missing") },
        path,
        mount,
      ),
    PersistentStorageError,
  );
  assert.throws(
    () => verifyPersistentStorage(config, path, () => []),
    PersistentStorageError,
  );
  const other = join(dir, "other");
  mkdirSync(other);
  assert.throws(
    () =>
      verifyPersistentStorage(
        { ...config, platformMountPath: other },
        path,
        mount,
      ),
    PersistentStorageError,
  );
  assert.throws(
    () =>
      verifyPersistentStorage(config, join(dir, "..", "outside.sqlite"), mount),
    PersistentStorageError,
  );
  writeFileSync(join(dir, "not-a-directory"), "fixture");
  assert.throws(
    () =>
      verifyPersistentStorage(
        config,
        join(dir, "not-a-directory", "pov.sqlite"),
        mount,
      ),
    PersistentStorageError,
  );
  assert.throws(
    () => verifyPersistentStorage(config, dir, mount),
    PersistentStorageError,
  );
  if (process.platform !== "linux")
    assert.throws(
      () => verifyPersistentStorage(config, path),
      PersistentStorageError,
    );
  const storageModule = new URL(
    "../src/db/persistent-storage.ts",
    import.meta.url,
  ).href;
  const denied = spawnSync(
    process.execPath,
    [
      "--experimental-permission",
      "--allow-fs-read=*",
      "--input-type=module",
      "-e",
      `import { verifyPersistentStorage, PersistentStorageError } from ${JSON.stringify(storageModule)};
    try { verifyPersistentStorage(${JSON.stringify(config)}, ${JSON.stringify(path)}, () => [${JSON.stringify(dir)}]); process.exitCode = 1; }
    catch (error) { if (!(error instanceof PersistentStorageError)) process.exitCode = 2; }`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(
    denied.status,
    0,
    "storage must fail closed when filesystem writes are denied",
  );
  assert.ok(!readdirSync(dir).includes("offline.sqlite"));
  verifyPersistentStorage(config, path, mount);
  assert.deepEqual(readdirSync(dir).sort(), ["not-a-directory", "other"]);
  openDatabase(path, "offline").close();
  assert.throws(() => openDatabase(path, "hybrid"));
  const retained = openDatabase(path);
  assert.equal(
    retained
      .prepare("SELECT value FROM app_metadata WHERE key = 'source_mode'")
      .get()?.value,
    "offline",
  );
  retained.close();
});

async function protectedApp(t: TestContext, accessCode = password) {
  const dir = directory(t, false);
  const db = openDatabase(join(dir, "session.sqlite"));
  await initializeOfflineFixtures(db);
  writeFileSync(
    join(dir, "index.html"),
    "<!doctype html><title>Fictional test workspace</title>",
  );
  let clock = Date.UTC(2026, 5, 15);
  const config = { ...settings(dir), password: accessCode };
  const access: ReturnType<typeof createDemoAccess> = createDemoAccess(config, {
    now: () => clock,
    onSignIn: (request, response, scope) =>
      sessions.startExecutive(request, response, scope),
  });
  const sessions = createPersonaSessions(fixturePersonaDirectory(db), {
    workspaceAllowed: access.workspaceAllowed,
    sessionScope: access.sessionId,
    secureCookies: true,
    now: () => clock,
  });
  const store = registryStore(db);
  const server = createApp(
    db,
    dir,
    {
      sessions,
      registry: createRegistry(store),
      sourceMode: "offline",
      integrations: createWorkspaceSources(db, { sourceMode: "offline" }),
      reporting: createReporting(reportingStore(db)),
    },
    access,
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${address.port}`;
  async function request(path: string, options: RequestInit = {}) {
    return proxyRequest(base + path, {
      ...options,
      headers: {
        host: new URL(origin).host,
        "x-forwarded-proto": "https",
        ...options.headers,
      },
    });
  }
  async function login(previous?: string, value = accessCode) {
    return request("/sign-in", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
        ...(previous ? { cookie: previous } : {}),
      },
      body: new URLSearchParams({ password: value }),
    });
  }
  const token = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Host-pov_demo="))
      ?.split(";")[0] ?? "";
  const persona = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith("pov_mvp_persona="))
      ?.split(";")[0] ?? "";
  async function select(shared: string, id = "fixture-se", earlier = "") {
    return request("/api/session", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: [shared, earlier].filter(Boolean).join("; "),
      },
      body: JSON.stringify({ personaId: id, role: "admin" }),
    });
  }
  return {
    request,
    login,
    token,
    persona,
    select,
    advance: (ms: number) => {
      clock += ms;
    },
    dir,
  };
}

test("hosted sign-in HTML preserves the same-origin form submission without accepting an opaque Origin", async (t) => {
  const { request, token } = await protectedApp(t);
  for (const [path, status] of [
    ["/sign-in", 200],
    ["/", 401],
  ] as const) {
    const form = await request(path);
    assert.equal(form.status, status);
    assert.equal(form.headers.get("referrer-policy"), "same-origin");
    assert.match(await form.text(), /<form method="post" action="\/sign-in">/);
  }

  const submit = (requestOrigin: string, value = password) =>
    request("/sign-in", {
      method: "POST",
      headers: {
        origin: requestOrigin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ password: value }),
    });
  const denied = await submit("null");
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "demo_request_denied" });
  assert.equal(denied.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(denied.headers.getSetCookie(), []);

  const retry = await submit(origin, "wrong access code");
  assert.equal(retry.status, 401);
  assert.equal(retry.headers.get("referrer-policy"), "same-origin");
  assert.deepEqual(retry.headers.getSetCookie(), []);

  const signedIn = await submit(origin);
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get("location"), "/my-workspace");
  assert.equal(signedIn.headers.get("referrer-policy"), "no-referrer");
  const shared = token(signedIn);
  assert.match(shared, /^__Host-pov_demo=/);
  assert.equal(
    (await request("/api/access", { headers: { cookie: shared } })).status,
    200,
  );
});

test("sign-in presentation loads anonymously without relaxing the hosted boundary", async (t) => {
  const { request } = await protectedApp(t);
  const page = await request("/sign-in");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(
    html,
    /<title>Sign in \| Factory \| POV Operations Platform<\/title>/,
  );
  assert.match(html, /<link rel="stylesheet" href="\/sign-in.css">/);
  assert.match(
    html,
    /<p class="intro">Enter your access code to continue\.<\/p>/,
  );
  assert.match(html, /<label for="access-code">Access code<\/label>/);
  assert.doesNotMatch(html, /shared access code/i);
  assert.match(
    html,
    /<input id="access-code" type="password" name="password" autocomplete="current-password" required maxlength="256">/,
  );
  assert.doesNotMatch(html, /<style\b|\sstyle=|<script\b/);

  for (const method of ["GET", "HEAD"]) {
    const stylesheet = await request("/sign-in.css", { method });
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get("content-type") ?? "", /^text\/css\b/);
    assert.equal(stylesheet.headers.get("cache-control"), "no-store");
    assert.equal(stylesheet.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      stylesheet.headers.get("content-security-policy") ?? "",
      /style-src 'self';/,
    );
    assert.deepEqual(stylesheet.headers.getSetCookie(), []);
    const css = await stylesheet.text();
    if (method === "HEAD") assert.equal(css, "");
    else {
      assert.match(css, /\.sign-in-card\s*\{/);
      assert.doesNotMatch(css, /@import|url\(/);
    }
  }
  for (const headers of [
    { host: "unapproved.invalid" },
    { "x-forwarded-proto": "http" },
    { "x-forwarded-proto": "https,http" },
    { "sec-fetch-site": "cross-site" },
  ] as Record<string, string>[]) {
    const denied = await request("/sign-in.css", { headers });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: "demo_request_denied" });
  }
  for (const path of ["/", "/assets/anything.css", "/api/access"]) {
    assert.equal((await request(path)).status, 401, path);
  }
});

test("hosted sign-in allows cross-site top-level visits but denies cross-site fetches and posts", async (t) => {
  const { request, login, token } = await protectedApp(t);
  const navigationHeaders = {
    "sec-fetch-site": "cross-site",
    "sec-fetch-mode": "navigate",
  };
  const page = await request("/sign-in", { headers: navigationHeaders });
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/);
  assert.match(await page.text(), /<form method="post" action="\/sign-in">/);

  const head = await request("/sign-in", {
    method: "HEAD",
    headers: navigationHeaders,
  });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  const signedIn = await login();
  assert.equal(signedIn.status, 303);
  const shared = token(signedIn);
  assert.match(shared, /^__Host-pov_demo=/);
  assert.equal(
    (await request("/api/access", { headers: { cookie: shared } })).status,
    200,
  );

  const fetched = await request("/api/access", {
    headers: {
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "cors",
    },
  });
  assert.equal(fetched.status, 403);
  assert.deepEqual(await fetched.json(), { error: "demo_request_denied" });

  const posted = await request("/sign-in", {
    method: "POST",
    headers: {
      origin,
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ password }),
  });
  assert.equal(posted.status, 403);
  assert.deepEqual(await posted.json(), { error: "demo_request_denied" });
});

test("hosted shared sign-in protects HTML, assets, all JSON and persona selection with exact host/proto/origin", async (t) => {
  const app = await protectedApp(t);
  const { request, login, token, persona, select } = app;
  const health = await request("/healthz", {
    headers: { host: "unapproved.invalid", "x-forwarded-proto": "http" },
  });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  for (const path of [
    "/",
    "/status",
    "/povs",
    "/povs/fixture-pov-lantern",
    "/assets/anything.js",
  ]) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    const text = await response.text();
    assert.ok(text.includes("Access code"));
    assert.doesNotMatch(text, /demo|fictional|persona/i);
    assert.doesNotMatch(text, /Switching views changes what you can see/);
    assert.ok(!text.includes(password));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(
      response.headers
        .get("content-security-policy")
        ?.includes("frame-ancestors 'none'"),
    );
  }
  for (const path of [
    "/api/bootstrap",
    "/api/access",
    "/api/session",
    "/api/personas",
    "/api/povs",
    "/api/integrations",
    "/api/settings",
  ]) {
    const response = await request(path);
    assert.equal(response.status, 401, path);
    assert.deepEqual(await response.json(), {
      error: "workspace_sign_in_required",
    });
  }
  assert.equal((await select("")).status, 401);
  assert.equal((await login(undefined, "wrong")).status, 401);
  const signedIn = await login();
  assert.equal(signedIn.status, 303);
  const shared = token(signedIn);
  assert.ok(shared.startsWith("__Host-pov_demo="));
  const attributes =
    signedIn.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Host-pov_demo=")) ?? "";
  assert.ok(
    ["Secure", "HttpOnly", "SameSite=Strict", "Path=/"].every((value) =>
      attributes.includes(value),
    ),
  );
  assert.equal(
    (await request("/api/access", { headers: { cookie: shared } })).status,
    200,
  );
  assert.equal(
    (await request("/api/session", { headers: { cookie: shared } })).status,
    200,
  );
  const chosen = await select(shared);
  const personaCookie = persona(chosen);
  assert.equal((await chosen.json()).persona.role, "se");
  const cookies = shared + "; " + personaCookie;
  assert.equal(
    (await request("/api/settings", { headers: { cookie: cookies } })).status,
    403,
  );
  assert.equal(
    (await request("/api/povs", { headers: { cookie: cookies } })).status,
    200,
  );
  assert.equal(
    (await request("/api/povs", { headers: { cookie: personaCookie } })).status,
    401,
  );
  for (const headers of [
    { host: "unapproved.invalid" },
    { "x-forwarded-proto": "http" },
    { "x-forwarded-proto": "https,http" },
    { "sec-fetch-site": "cross-site" },
  ] as Record<string, string>[])
    assert.equal(
      (await request("/api/povs", { headers: { cookie: cookies, ...headers } }))
        .status,
      403,
    );
  for (const suppliedOrigin of [undefined, "https://other.invalid", "null"]) {
    const headers: Record<string, string> = {
      cookie: cookies,
      "content-type": "application/json",
    };
    if (suppliedOrigin) headers.origin = suppliedOrigin;
    const response = await request("/api/session", {
      method: "POST",
      headers,
      body: JSON.stringify({ personaId: "fixture-admin" }),
    });
    assert.equal(response.status, 403);
  }
  const forged = shared.slice(0, -1) + (shared.endsWith("a") ? "b" : "a");
  assert.equal(
    (await request("/api/session", { headers: { cookie: forged } })).status,
    401,
  );
  assert.equal(
    (
      await request("/api/session", {
        headers: { cookie: shared + "; " + shared },
      })
    ).status,
    401,
  );
});

test("fresh sign-in starts Executive once while explicit views and direct-route permissions remain intact", async (t) => {
  const { request, login, token, persona, select } = await protectedApp(t);
  assert.equal((await request("/my-workspace")).status, 401);
  assert.deepEqual(
    (await login(undefined, "wrong")).headers.getSetCookie(),
    [],
  );
  const signedIn = await login();
  const shared = token(signedIn);
  const executive = persona(signedIn);
  assert.ok(shared && executive);
  assert.equal(signedIn.headers.get("location"), "/my-workspace");
  const headers = { cookie: `${shared}; ${executive}` };
  const view = await (await request("/api/session", { headers })).json();
  assert.equal(view.persona.role, "executive");
  assert.equal(view.capabilities.administration, false);
  assert.equal(view.capabilities.teamWorkspace, true);
  for (const path of ["/my-workspace", "/reporting", "/api/reporting"]) {
    assert.equal((await request(path, { headers })).status, 200, path);
  }
  for (const path of ["/integrations", "/settings", "/api/settings"]) {
    assert.equal((await request(path, { headers })).status, 403, path);
  }
  const choices = await (await request("/api/personas", { headers })).json();
  assert.deepEqual(
    choices.personas.map((p: { label: string }) => p.label),
    ["Solutions engineer", "SE manager", "Executive", "Administrator"],
  );

  const switched = await select(shared, "fixture-se", executive);
  const selected = persona(switched);
  const selectedHeaders = { cookie: `${shared}; ${selected}` };
  for (let reload = 0; reload < 2; reload++) {
    const response = await request("/api/session", {
      headers: selectedHeaders,
    });
    assert.equal((await response.json()).persona.role, "se");
    assert.deepEqual(response.headers.getSetCookie(), []);
    assert.equal(
      (await request("/my-workspace", { headers: selectedHeaders })).status,
      200,
    );
    assert.equal(
      (await request("/team-workspace", { headers: selectedHeaders })).status,
      403,
    );
  }
  assert.equal(
    (await request("/api/session", { headers: { cookie: shared } })).status,
    200,
  );
  assert.equal(
    (
      await (
        await request("/api/session", { headers: { cookie: shared } })
      ).json()
    ).persona,
    null,
  );
  const signedOut = await request("/sign-out", {
    method: "POST",
    headers: { ...selectedHeaders, origin },
  });
  assert.equal(signedOut.status, 303);
  assert.equal(
    (await request("/api/session", { headers: selectedHeaders })).status,
    401,
  );
  const fresh = await login();
  const freshView = await (
    await request("/api/session", {
      headers: { cookie: `${token(fresh)}; ${persona(fresh)}` },
    })
  ).json();
  assert.equal(freshView.persona.role, "executive");
});

test("hosted workspace HTML preserves the same-origin sign-out form submission", async (t) => {
  const { request, login, token, persona, select } = await protectedApp(t);
  const shared = token(await login());
  const actor = persona(await select(shared, "fixture-admin"));
  assert.ok(shared && actor);
  const cookie = `${shared}; ${actor}`;
  for (const path of ["/", "/reporting"]) {
    const page = await request(path, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/);
    assert.equal(page.headers.get("referrer-policy"), "same-origin", path);
  }
  const api = await request("/api/access", { headers: { cookie } });
  assert.equal(api.status, 200);
  assert.equal(api.headers.get("referrer-policy"), "no-referrer");

  const submit = (requestOrigin: string) =>
    request("/sign-out", {
      method: "POST",
      headers: {
        cookie,
        origin: requestOrigin,
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "navigate",
        "content-type": "application/x-www-form-urlencoded",
      },
    });
  const denied = await submit("null");
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "demo_request_denied" });
  assert.deepEqual(denied.headers.getSetCookie(), []);
  assert.equal(
    (await request("/api/access", { headers: { cookie } })).status,
    200,
  );

  const signedOut = await submit(origin);
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.get("location"), "/sign-in");
  const cleared = signedOut.headers.getSetCookie();
  assert.equal(cleared.length, 2);
  for (const name of ["__Host-pov_demo", "pov_mvp_persona"]) {
    const expired = cleared.find((value) => value.startsWith(`${name}=;`));
    assert.ok(expired, `${name} should be cleared`);
    assert.match(expired, /; Expires=Thu, 01 Jan 1970/);
    assert.match(expired, /; Path=\/;/);
    assert.match(expired, /; HttpOnly\b/);
    assert.match(expired, /; Secure\b/);
    assert.match(expired, /; SameSite=Strict\b/);
  }
  for (const path of ["/", "/api/access"]) {
    assert.equal(
      (await request(path, { headers: { cookie } })).status,
      401,
      path,
    );
  }
});

test("logout, absolute expiration, login rotation and parent binding invalidate old persona access", async (t) => {
  const app = await protectedApp(t);
  const { request, login, token, persona, select } = app;
  const shared = token(await login());
  const actor = persona(await select(shared, "fixture-admin"));
  const both = shared + "; " + actor;
  assert.equal(
    (await request("/api/settings", { headers: { cookie: both } })).status,
    200,
  );
  const deniedLogout = await request("/sign-out", {
    method: "POST",
    headers: { cookie: both },
  });
  assert.equal(deniedLogout.status, 403);
  const loggedOut = await request("/sign-out", {
    method: "POST",
    headers: { cookie: both, origin },
  });
  assert.equal(loggedOut.status, 303);
  assert.equal(
    (await request("/api/settings", { headers: { cookie: both } })).status,
    401,
  );
  const fresh = token(await login());
  const reused = await request("/api/session", {
    headers: { cookie: fresh + "; " + actor },
  });
  assert.equal((await reused.json()).persona, null);
  const prime = persona(await select(fresh));
  const rotated = token(await login(fresh));
  assert.ok(rotated !== fresh);
  assert.equal(
    (await request("/api/session", { headers: { cookie: fresh } })).status,
    401,
  );
  assert.equal(
    (
      await (
        await request("/api/session", {
          headers: { cookie: rotated + "; " + prime },
        })
      ).json()
    ).persona,
    null,
  );
  app.advance(demoSessionLifetimeMs);
  assert.equal(
    (await request("/api/session", { headers: { cookie: rotated } })).status,
    401,
  );
});

test("shared login is globally bounded before password work and errors never reflect submitted secrets", async (t) => {
  const app = await protectedApp(t);
  for (let i = 0; i < 10; i++) {
    const response = await app.login(undefined, "wrong");
    assert.equal(response.status, 401);
    assert.ok(!(await response.text()).includes("wrong"));
  }
  const limited = await app.login();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.ok(
    !limited.headers
      .getSetCookie()
      .some((value) => value.startsWith("__Host-pov_demo=")),
  );
  app.advance(60_000);
  assert.equal((await app.login()).status, 303);
});

test("maximum-length Unicode access codes fit the bounded form parser", async (t) => {
  const app = await protectedApp(t, "\u3042".repeat(256));
  assert.equal((await app.login()).status, 303);
  const oversized = await app.request("/sign-in", {
    method: "POST",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "x".repeat(5000) }),
  });
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), {
    error: "invalid_sign_in_request",
  });
});

test("hosted server composition uses the configured guards with only a loopback test listener", async (t) => {
  const dir = directory(t, false);
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const config = loadServerConfig(
    { ...environment(dir), RAILWAY_GIT_COMMIT_SHA: commit },
    join(dir, "absent.env"),
  );
  const started = await start({
    config,
    readMounts: () => [dir],
    listenHost: "127.0.0.1",
  });
  assert.ok(started);
  if (!started.server.listening) await once(started.server, "listening");
  const address = started.server.address();
  assert.ok(address && typeof address !== "string");
  assert.equal(address.address, "127.0.0.1");
  t.after(async () => {
    started.server.closeAllConnections();
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
    started.database.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const response = await proxyRequest(
    `http://127.0.0.1:${address.port}/api/personas`,
    {
      headers: { host: new URL(origin).host, "x-forwarded-proto": "https" },
    },
  );
  assert.equal(response.status, 401);
  const health = await fetch(`http://127.0.0.1:${address.port}/healthz`);
  assert.deepEqual(await health.json(), { status: "ok", commit });
  assert.ok(readFileSync(join(dir, "offline.sqlite")).length > 0);
});
