const legacyReasonLabels: Record<string, string> = {
  // Stored reasons are part of notification identity; relabel on display only.
  "Assign an accountable prime SE.": "Assign a primary SE.",
};

export function alertReasonLabel(reason: string) {
  return legacyReasonLabels[reason] ?? reason;
}
