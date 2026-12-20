import { useEffect, useState } from "react";
import type { BootstrapInfo } from "../../src/contracts/bootstrap.ts";
import { WorkspaceApp } from "./Workspace.tsx";

type Status =
  | { kind: "loading" }
  | { kind: "ready"; info: BootstrapInfo }
  | { kind: "unavailable" };

function ServiceStatus() {
  const [status, setStatus] = useState<Status>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadStatus() {
      try {
        const response = await fetch("/api/bootstrap", { signal });
        if (!response.ok) throw new Error("Bootstrap API unavailable");
        const info: BootstrapInfo = await response.json();
        if (typeof info?.initializedAt !== "string") {
          throw new Error("Bootstrap API returned invalid data");
        }
        if (!signal.aborted) setStatus({ kind: "ready", info });
      } catch {
        if (!signal.aborted) setStatus({ kind: "unavailable" });
      }
    }

    void loadStatus();
    return () => controller.abort();
  }, []);

  return (
    <div className="service-status" role="status">
      {status.kind === "loading" && <p>Checking database status…</p>}
      {status.kind === "unavailable" && (
        <p>Database status unavailable. Refresh to try again.</p>
      )}
      {status.kind === "ready" && (
        <>
          <p>
            <strong>SQLite ready</strong>
          </p>
          <p>
            Initialized at{" "}
            <time dateTime={status.info.initializedAt}>
              {status.info.initializedAt}
            </time>
          </p>
        </>
      )}
    </div>
  );
}

export function App() {
  const onStatusPage = /^\/status\/?$/i.test(window.location.pathname);
  if (!onStatusPage) return <WorkspaceApp />;

  return (
    <main>
      <div className="brand-lockup status-brand">
        <p className="brand">Factory</p>
        <p className="brand-context">POV Operations Platform</p>
      </div>
      <h1>Service status</h1>
      <p className="intro">SQLite readiness from the Express API.</p>
      <section aria-labelledby="status-heading">
        <h2 id="status-heading">Database</h2>
        <ServiceStatus />
        <div className="service-links">
          <a href="/">Back to overview</a>
          <a href="/healthz">Check database health</a>
        </div>
      </section>
    </main>
  );
}
