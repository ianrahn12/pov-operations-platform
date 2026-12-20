import { type ReactNode, useEffect, useState } from "react";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(
  path: string,
  signal?: AbortSignal,
  write?: { method: string; body: object },
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    signal,
    ...(write
      ? {
          method: write.method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(write.body),
        }
      : {}),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const messages: Record<string, string> = {
      invalid_completion_date: "Enter a valid completion date.",
      invalid_work_date: "Enter a valid work date.",
      invalid_effort_minutes: "Enter a nonnegative whole number of minutes.",
      actual_start_required:
        "Record an actual start date before making the POV active.",
      target_before_start: "Target completion cannot be before actual start.",
      invalid_prime_se: "Choose an eligible SE on the selected team.",
      completion_before_start:
        "Completion cannot be before the actual start date.",
      acknowledgment_evidence_required:
        "Describe the acknowledgment before choosing Received.",
      reset_confirmation_required: "Type the exact confirmation phrase.",
      source_operation_in_progress: "A source operation is already running.",
      incompatible_source_target: "The selected POV is not an eligible match.",
      source_link_unavailable: "This record cannot be linked or unlinked.",
      source_resolution_reason_required: "Enter a reason for the decision.",
      plan_revision_changed:
        "The source plan changed. Reload before selecting it again.",
      workspace_revision_changed:
        "Local scope or criteria changed. Reload before applying a plan.",
      manual_plan_content_conflict:
        "Local scope or criteria contain edits. They were preserved; review them before applying another plan.",
      incompatible_plan_target:
        "This plan is not an eligible, nonconflicting match for this POV.",
      plan_not_linked: "Link the selected plan before applying it.",
      plan_content_not_editable:
        "The source plan exceeds the editable workspace limits. Its source content was preserved.",
    };
    throw new ApiError(
      response.status,
      messages[data?.error] ??
        {
          401: "Choose a view to continue.",
          403: "This action is not available in the selected view.",
          404: "This page or POV is not available.",
        }[response.status as 401 | 403 | 404] ??
        "The request could not be completed. Review your inputs and try again.",
    );
  }
  return response.json();
}

type Load<T> =
  | { value: T; error?: never }
  | { value?: never; error: string }
  | { value?: never; error?: never };

export function useApi<T>(path: string) {
  const [state, setState] = useState<Load<T>>({});
  useEffect(() => {
    const controller = new AbortController();
    void api<T>(path, controller.signal)
      .then((value) => setState({ value }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            error:
              error instanceof ApiError
                ? error.message
                : "Could not load workspace data.",
          });
      });
    return () => controller.abort();
  }, [path]);
  return [state, setState] as const;
}

export function Loaded<T>({
  state,
  children,
}: {
  state: Load<T>;
  children: (value: T) => ReactNode;
}) {
  if (state.error) return <p role="alert">{state.error}</p>;
  if (state.value === undefined) return <p role="status">Loading…</p>;
  return children(state.value);
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  function submit(run: () => Promise<string | undefined>) {
    setBusy(true);
    setNotice(undefined);
    void run()
      .then((message) => {
        if (message) setNotice({ text: message });
      })
      .catch((error: unknown) =>
        setNotice({
          text:
            error instanceof ApiError
              ? error.message
              : "Could not save the change.",
          error: true,
        }),
      )
      .finally(() => setBusy(false));
  }
  return {
    busy,
    submit,
    notice: notice && (
      <p className="notice" role={notice.error ? "alert" : "status"}>
        {notice.text}
      </p>
    ),
  };
}
