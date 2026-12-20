// Stored reasons are part of notification identity; relabel on display only.
// A Map avoids inherited Object.prototype keys matching manual reason text.
const legacyReasonLabels = new Map([
  ["Assign an accountable prime SE.", "Assign a primary SE."],
]);

export function alertReasonLabel(reason: string) {
  return legacyReasonLabels.get(reason) ?? reason;
}
