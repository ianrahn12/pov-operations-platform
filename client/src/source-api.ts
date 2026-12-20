import type {
  IntegrationSourcesView,
  PovSourcesView,
} from "../../src/contracts/source-workspace.ts";
import type { SourceSystem } from "../../src/contracts/sources.ts";
import { api } from "./workspace-api.tsx";

function post<T>(path: string, body: object) {
  return api<T>(path, undefined, { method: "POST", body });
}

const povPath = (id: string) => `/povs/${encodeURIComponent(id)}`;
export type SourceDecision = {
  disposition: "link" | "unlink" | "dismiss";
  reason: string;
  povId?: string;
};

export const sourceApi = {
  plan: (
    povId: string,
    externalId: string,
    action: "link" | "apply",
    input: {
      expectedRevision: string | null;
      reason: string;
      expectedWorkspaceRevision?: string;
    },
  ) =>
    post<{ status: string }>(
      `${povPath(povId)}/plans/${encodeURIComponent(externalId)}/${action}`,
      input,
    ),
  status: (signal: AbortSignal) =>
    api<IntegrationSourcesView>("/integrations", signal),
  sync: (source: SourceSystem, action: "sync" | "advance" | "replay") =>
    post<IntegrationSourcesView>(
      `/integrations/${source.replaceAll("_", "-")}/sync`,
      { action },
    ),
  reset: (confirmation: string) =>
    post<IntegrationSourcesView>("/settings/reset", { confirmation }),
  pov: (id: string, signal?: AbortSignal) =>
    api<PovSourcesView>(`${povPath(id)}/sources`, signal),
  issue: (issueId: string, decision: SourceDecision, povId?: string) =>
    post<{ resolved: boolean }>(
      `${povId ? `${povPath(povId)}/source-issues` : "/integrations/issues"}/${encodeURIComponent(issueId)}`,
      decision,
    ),
  unlink: (
    povId: string,
    source: SourceSystem,
    externalId: string,
    reason: string,
  ) =>
    post<{ resolved: boolean }>(
      `${povPath(povId)}/sources/${source}/${encodeURIComponent(externalId)}`,
      { disposition: "unlink", reason },
    ),
};
