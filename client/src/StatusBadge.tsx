import type { Health, PovLifecycle } from "../../src/contracts/pov.ts";

export const lifecycle = {
  planned: "Planned",
  active: "Active",
  on_hold: "On Hold",
  closed: "Closed",
};
export const healthNames = {
  at_risk: "At risk",
  needs_attention: "Needs attention",
  on_track: "On track",
  not_assessed: "Not assessed",
};

export function StatusBadge({ value }: { value: Health | PovLifecycle }) {
  const labels = { ...lifecycle, ...healthNames };
  const tone =
    value === "at_risk"
      ? "risk"
      : value === "needs_attention"
        ? "attention"
        : value === "on_track"
          ? "success"
          : "neutral";
  return (
    <span className="status-badge" data-tone={tone}>
      {labels[value]}
    </span>
  );
}
