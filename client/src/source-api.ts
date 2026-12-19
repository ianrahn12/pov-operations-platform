import type {
  IntegrationSourcesView,
  PovSourcesView,
} from "../../src/contracts/source-workspace.ts";
import type { SourceSystem } from "../../src/contracts/sources.ts";

const messages: Record<string, string> = {
  reset_confirmation_required: "Type the exact confirmation phrase.",
  source_operation_in_progress: "A source operation is already running.",
  incompatible_source_target: "The selected POV is not an eligible match.",
  source_link_unavailable: "This record cannot be linked or unlinked.",
  source_resolution_reason_required: "Enter a reason for the decision.",
};

async function request<T>(
  path: string,
  data?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    signal,
    ...(data && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(
      messages[error?.error] ??
        (response.status === 403
          ? "The selected persona cannot use this source action."
          : response.status === 404
            ? "This source record is no longer available."
            : response.status === 401
              ? "Select a fictional persona to continue."
              : "The source request failed. Try again."),
    );
  }
  return response.json();
}

const povPath = (id: string) => `/povs/${encodeURIComponent(id)}`;
export type SourceDecision = {
  disposition: "link" | "unlink" | "dismiss";
  reason: string;
  povId?: string;
};

export const sourceApi = {
  status: (signal: AbortSignal) =>
    request<IntegrationSourcesView>("/integrations", undefined, signal),
  sync: (source: SourceSystem, action: "sync" | "advance" | "replay") =>
    request<IntegrationSourcesView>(
      `/integrations/${source.replaceAll("_", "-")}/sync`,
      { action },
    ),
  reset: (confirmation: string) =>
    request<IntegrationSourcesView>("/settings/reset", { confirmation }),
  pov: (id: string, signal?: AbortSignal) =>
    request<PovSourcesView>(`${povPath(id)}/sources`, undefined, signal),
  issue: (issueId: string, decision: SourceDecision, povId?: string) =>
    request<{ resolved: boolean }>(
      `${povId ? `${povPath(povId)}/source-issues` : "/integrations/issues"}/${encodeURIComponent(issueId)}`,
      decision,
    ),
  unlink: (
    povId: string,
    source: SourceSystem,
    externalId: string,
    reason: string,
  ) =>
    request<{ resolved: boolean }>(
      `${povPath(povId)}/sources/${source}/${encodeURIComponent(externalId)}`,
      { disposition: "unlink", reason },
    ),
};
